//go:build unix

package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestSlotControlResolveDownloadPoliciesFakeIPAndStrict(t *testing.T) {
	t.Run("fake-ip TUN mode allows DNS-resolved 198.18.0.0/15 while blocking literal Fake-IP, non-canonical literals, private, and RFC 6598 IPs", func(t *testing.T) {
		var lookupCalls atomic.Int32
		srv := &SlotControlServer{
			cfg: SlotControlConfig{
				ArchiveLookupIP: func(_ context.Context, _, host string) ([]netip.Addr, error) {
					lookupCalls.Add(1)
					switch host {
					case "api.github.com":
						return []netip.Addr{netip.MustParseAddr("198.18.0.10")}, nil
					case "github.com":
						return []netip.Addr{netip.MustParseAddr("198.18.0.17")}, nil
					case "release-assets.githubusercontent.com":
						return []netip.Addr{netip.MustParseAddr("198.18.3.157")}, nil
					case "private.example":
						return []netip.Addr{netip.MustParseAddr("10.0.0.1")}, nil
					case "cgnat.example":
						return []netip.Addr{netip.MustParseAddr("100.64.0.1")}, nil
					default:
						return nil, fmt.Errorf("unexpected host %s", host)
					}
				},
			},
		}

		literalPolicy, dialPolicy := srv.resolveDownloadPolicies(context.Background())

		// DNS-resolved RFC 2544 Fake-IP addresses are permitted in Fake-IP TUN mode.
		if !dialPolicy(netip.MustParseAddr("198.18.0.17")) {
			t.Fatal("dialPolicy must permit 198.18.0.17 in Fake-IP TUN mode")
		}
		if !dialPolicy(netip.MustParseAddr("198.18.3.157")) {
			t.Fatal("dialPolicy must permit 198.18.3.157 in Fake-IP TUN mode")
		}

		// Literal Fake-IP, trailing-dot localhost, and non-canonical IPv4 forms remain strictly rejected.
		if literalPolicy(netip.MustParseAddr("198.18.0.17")) {
			t.Fatal("literalPolicy must reject literal 198.18.0.17 even in Fake-IP TUN mode")
		}
		blockedURLs := []string{
			"https://198.18.0.17/slot.tar.gz",
			"https://198.18.0.17./slot.tar.gz",
			"https://0xc6.0x12.0x00.0x11/slot.tar.gz",
			"https://0xc6120011/slot.tar.gz",
			"https://3323068433/slot.tar.gz",
			"https://198.18.17/slot.tar.gz",
			"https://0306.022.0.021/slot.tar.gz",
			"https://localhost./slot.tar.gz",
			"https://sub.localhost./slot.tar.gz",
			"https://[::ffff:198.18.0.17]/slot.tar.gz",
		}
		client := srv.newSSRFProtectedHTTPClient(context.Background())
		for _, rawURL := range blockedURLs {
			if _, err := validateSlotArchiveHTTPSURL(rawURL, literalPolicy); err == nil {
				t.Fatalf("expected archive_url %q to be rejected", rawURL)
			}
			req, err := http.NewRequest(http.MethodGet, rawURL, nil)
			if err != nil {
				t.Fatalf("NewRequest(%q): %v", rawURL, err)
			}
			if err := client.CheckRedirect(req, []*http.Request{req}); err == nil {
				t.Fatalf("expected CheckRedirect to block %q", rawURL)
			}
		}

		// Private, loopback, link-local, and RFC 6598 addresses remain strictly blocked in Fake-IP TUN mode.
		for _, blocked := range []string{"127.0.0.1", "10.10.10.3", "100.64.0.1", "192.168.1.1", "172.16.0.1", "169.254.169.254", "::1", "fc00::1"} {
			if dialPolicy(netip.MustParseAddr(blocked)) {
				t.Fatalf("dialPolicy must reject %s even in Fake-IP TUN mode", blocked)
			}
		}

		// Redirects to domain targets (e.g. release-assets.githubusercontent.com) pass URL validation.
		domainReq, err := http.NewRequest(http.MethodGet, "https://release-assets.githubusercontent.com/slot.tar.gz", nil)
		if err != nil {
			t.Fatal(err)
		}
		if err := client.CheckRedirect(domainReq, []*http.Request{domainReq}); err != nil {
			t.Fatalf("expected CheckRedirect to allow HTTPS domain redirect target, got: %v", err)
		}

		// Direct DialContext enforcement: literal & non-canonical hosts must be rejected BEFORE DNS lookup.
		transport, ok := client.Transport.(*http.Transport)
		if !ok || transport.DialContext == nil {
			t.Fatal("expected *http.Transport with DialContext")
		}
		beforeLookups := lookupCalls.Load()
		for _, hostPort := range []string{
			"198.18.0.17:443",
			"198.18.0.17.:443",
			"0xc6.0x12.0x00.0x11:443",
			"0xc6120011:443",
			"3323068433:443",
			"198.18.17:443",
			"0306.022.0.021:443",
			"localhost.:443",
			"sub.localhost.:443",
		} {
			conn, dialErr := transport.DialContext(context.Background(), "tcp", hostPort)
			if conn != nil {
				_ = conn.Close()
			}
			if dialErr == nil {
				t.Fatalf("DialContext must reject literal/non-canonical target %q", hostPort)
			}
		}
		if got := lookupCalls.Load(); got != beforeLookups {
			t.Fatalf("DialContext must reject literal/non-canonical targets before DNS lookup (lookups increased from %d to %d)", beforeLookups, got)
		}

		// Direct DialContext enforcement: DNS-resolved private & RFC 6598 targets are blocked by dialPolicy.
		for _, blockedHost := range []string{"private.example:443", "cgnat.example:443"} {
			conn, dialErr := transport.DialContext(context.Background(), "tcp", blockedHost)
			if conn != nil {
				_ = conn.Close()
			}
			if dialErr == nil || !strings.Contains(dialErr.Error(), "disallowed IP") {
				t.Fatalf("DialContext(%q) expected disallowed IP error, got: %v", blockedHost, dialErr)
			}
		}

		// Direct DialContext enforcement: DNS-resolved Fake-IP target passes dialPolicy and proceeds to net.Dialer.
		dialCtx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
		defer cancel()
		conn, dialErr := transport.DialContext(dialCtx, "tcp", "release-assets.githubusercontent.com:443")
		if conn != nil {
			_ = conn.Close()
		}
		if dialErr != nil && (strings.Contains(dialErr.Error(), "disallowed") || strings.Contains(dialErr.Error(), "not permitted")) {
			t.Fatalf("DialContext must allow DNS-resolved Fake-IP in Fake-IP TUN mode instead of policy block, got: %v", dialErr)
		}
	})

	t.Run("standard public DNS mode rejects 198.18.0.0/15 for both literal and DNS-resolved hosts", func(t *testing.T) {
		srv := &SlotControlServer{
			cfg: SlotControlConfig{
				ArchiveLookupIP: func(_ context.Context, _, host string) ([]netip.Addr, error) {
					switch host {
					case "api.github.com":
						return []netip.Addr{netip.MustParseAddr("140.82.121.6")}, nil
					default:
						return []netip.Addr{netip.MustParseAddr("198.18.0.17")}, nil
					}
				},
			},
		}

		literalPolicy, dialPolicy := srv.resolveDownloadPolicies(context.Background())
		if literalPolicy(netip.MustParseAddr("198.18.0.17")) {
			t.Fatal("literalPolicy must reject 198.18.0.17 in standard public DNS mode")
		}
		if dialPolicy(netip.MustParseAddr("198.18.0.17")) {
			t.Fatal("dialPolicy must reject 198.18.0.17 in standard public DNS mode")
		}
		if !dialPolicy(netip.MustParseAddr("140.82.121.6")) {
			t.Fatal("dialPolicy must permit public IP 140.82.121.6")
		}

		client := srv.newSSRFProtectedHTTPClient(context.Background())
		transport := client.Transport.(*http.Transport)
		conn, err := transport.DialContext(context.Background(), "tcp", "github.com:443")
		if conn != nil {
			_ = conn.Close()
		}
		if err == nil || !strings.Contains(err.Error(), "disallowed IP 198.18.0.17") {
			t.Fatalf("expected DialContext to block 198.18.0.17 in standard DNS mode, got: %v", err)
		}
	})

	t.Run("mixed Fake-IP and private api.github.com probe falls back to strict public-only policy", func(t *testing.T) {
		srv := &SlotControlServer{
			cfg: SlotControlConfig{
				ArchiveLookupIP: func(_ context.Context, _, host string) ([]netip.Addr, error) {
					switch host {
					case "api.github.com":
						return []netip.Addr{
							netip.MustParseAddr("198.18.0.10"),
							netip.MustParseAddr("10.0.0.1"),
						}, nil
					default:
						return []netip.Addr{netip.MustParseAddr("198.18.3.157")}, nil
					}
				},
			},
		}

		literalPolicy, dialPolicy := srv.resolveDownloadPolicies(context.Background())
		if literalPolicy(netip.MustParseAddr("198.18.3.157")) {
			t.Fatal("literalPolicy must reject 198.18.3.157 when api.github.com returns mixed private+Fake-IP")
		}
		if dialPolicy(netip.MustParseAddr("198.18.3.157")) {
			t.Fatal("dialPolicy must fall back to strict public-only when api.github.com returns mixed private+Fake-IP")
		}
	})

	t.Run("explicit custom ArchiveAddrPolicy overrides auto-detection for both literal and dial checks", func(t *testing.T) {
		custom := func(ip netip.Addr) bool { return ip.IsLoopback() }
		srv := &SlotControlServer{
			cfg: SlotControlConfig{
				ArchiveAddrPolicy: custom,
			},
		}
		literalPolicy, dialPolicy := srv.resolveDownloadPolicies(context.Background())
		if !literalPolicy(netip.MustParseAddr("127.0.0.1")) || !dialPolicy(netip.MustParseAddr("127.0.0.1")) {
			t.Fatal("explicit custom ArchiveAddrPolicy must be preserved")
		}
		if dialPolicy(netip.MustParseAddr("198.18.0.17")) {
			t.Fatal("explicit custom ArchiveAddrPolicy must not be widened to Fake-IP")
		}
	})

	t.Run("StartSlotControlServer preserves nil ArchiveAddrPolicy and rejects literal Fake-IP and non-canonical hosts via HTTP prepare", func(t *testing.T) {
		dataDir := t.TempDir()
		store := NewSlotStoreWithOwner(
			filepath.Join(dataDir, "runtime", "cpamp"),
			filepath.Join(dataDir, "runtime", "cpamp", "slots"),
			filepath.Join(dataDir, "runtime", "cpamp", "slot-state.json"),
			1,
			os.Geteuid(),
			false,
		)
		tok := strings.Repeat("a", 32)
		srv, err := StartSlotControlServer(SlotControlConfig{
			ListenAddr:    "127.0.0.1:0",
			Mode:          LauncherModeDocker,
			LauncherToken: tok,
			Base: BaseInstallationInfo{
				BaseVersion: "v2.0.0-beta.2",
			},
			DataDir:    dataDir,
			ManagerUID: os.Geteuid(),
			Store:      store,
			ArchiveLookupIP: func(_ context.Context, _, host string) ([]netip.Addr, error) {
				if host == "api.github.com" {
					return []netip.Addr{netip.MustParseAddr("198.18.0.10")}, nil
				}
				return []netip.Addr{netip.MustParseAddr("198.18.0.17")}, nil
			},
		})
		if err != nil {
			t.Fatalf("StartSlotControlServer failed: %v", err)
		}
		defer func() {
			_ = srv.Shutdown(context.Background())
		}()

		if srv.cfg.ArchiveAddrPolicy != nil {
			t.Fatal("StartSlotControlServer must keep nil ArchiveAddrPolicy for per-download Fake-IP detection")
		}
		_, dialPolicy := srv.resolveDownloadPolicies(context.Background())
		if !dialPolicy(netip.MustParseAddr("198.18.0.17")) {
			t.Fatal("expected Fake-IP dialPolicy after StartSlotControlServer with nil ArchiveAddrPolicy")
		}
		if srv.literalArchiveAddrPolicy()(netip.MustParseAddr("198.18.0.17")) {
			t.Fatal("expected strict literalArchiveAddrPolicy to reject 198.18.0.17")
		}

		httpClient := &http.Client{Timeout: 5 * time.Second}
		for _, badURL := range []string{
			"https://198.18.0.17/slot.tar.gz",
			"https://198.18.0.17./slot.tar.gz",
			"https://0xc6.0x12.0x00.0x11/slot.tar.gz",
			"https://3323068433/slot.tar.gz",
			"https://localhost./slot.tar.gz",
			"https://sub.localhost./slot.tar.gz",
		} {
			body, err := json.Marshal(map[string]any{
				"target_version":  "v2.0.0-beta.3",
				"archive_url":     badURL,
				"expected_sha256": "sha256:" + strings.Repeat("b", 64),
				"expected_size":   1024,
			})
			if err != nil {
				t.Fatal(err)
			}
			req, err := http.NewRequest(http.MethodPost, "http://"+srv.BoundAddr()+"/v1/launcher/slot/prepare", bytes.NewReader(body))
			if err != nil {
				t.Fatal(err)
			}
			req.Header.Set("Authorization", "Bearer "+tok)
			req.Header.Set("Content-Type", "application/json")
			resp, err := httpClient.Do(req)
			if err != nil {
				t.Fatalf("POST /prepare(%q): %v", badURL, err)
			}
			respBytes, readErr := io.ReadAll(resp.Body)
			_ = resp.Body.Close()
			if readErr != nil {
				t.Fatalf("POST /prepare(%q) read body: %v", badURL, readErr)
			}
			if resp.StatusCode != http.StatusBadRequest {
				t.Fatalf("POST /prepare(%q): expected HTTP 400, got %d (%s)", badURL, resp.StatusCode, string(respBytes))
			}
			var errResp slotErrorEnvelope
			if err := json.Unmarshal(respBytes, &errResp); err != nil {
				t.Fatalf("POST /prepare(%q): decode error JSON %q: %v", badURL, string(respBytes), err)
			}
			if errResp.Code != SlotCodeInvalidRequest {
				t.Fatalf("POST /prepare(%q): expected code=%q, got %q (body=%s)", badURL, SlotCodeInvalidRequest, errResp.Code, string(respBytes))
			}
			if !strings.Contains(errResp.Message, "archive_url") || strings.Contains(errResp.Message, "expected_sha256") {
				t.Fatalf("POST /prepare(%q): expected archive_url rejection message, got %q (body=%s)", badURL, errResp.Message, string(respBytes))
			}
		}
	})
}

func TestSanitizeSlotDownloadErrorStripsPresignedQueryTokens(t *testing.T) {
	t.Run("flat url.Error keeps inner cause without URL query", func(t *testing.T) {
		raw := &url.Error{
			Op:  "Get",
			URL: "https://release-assets.githubusercontent.com/slot.tar.gz?jwt=secret-token&sig=deadbeef",
			Err: errors.New(`archive host "release-assets.githubusercontent.com" resolved to disallowed IP 198.18.3.157`),
		}
		got := sanitizeSlotDownloadError(raw)
		if strings.Contains(got, "secret-token") || strings.Contains(got, "deadbeef") || strings.Contains(got, "jwt=") {
			t.Fatalf("sanitizeSlotDownloadError leaked query parameters: %q", got)
		}
		if !strings.Contains(got, "198.18.3.157") {
			t.Fatalf("sanitizeSlotDownloadError lost inner cause: %q", got)
		}
	})

	t.Run("malformed redirect Location header never leaks presigned query tokens", func(t *testing.T) {
		for _, location := range []string{
			"https://release-assets.githubusercontent.com/slot%ZZ.tar.gz?jwt=secret-token&sig=deadbeef",
			"/assets/slot%ZZ.tar.gz?jwt=secret-token&sig=deadbeef",
		} {
			ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Location", location)
				w.WriteHeader(http.StatusFound)
			}))
			_, err := ts.Client().Get(ts.URL + "/download")
			ts.Close()
			if err == nil {
				t.Fatalf("expected redirect Location parse error for %q", location)
			}
			got := sanitizeSlotDownloadError(err)
			if strings.Contains(got, "secret-token") || strings.Contains(got, "deadbeef") || strings.Contains(got, "jwt=") || strings.Contains(got, "sig=") {
				t.Fatalf("sanitizeSlotDownloadError leaked Location header tokens for %q: %q", location, got)
			}
			if !strings.Contains(got, "Location header") {
				t.Fatalf("expected sanitized Location diagnostic, got: %q", got)
			}
		}
	})

	t.Run("nested url.Error unwraps all layers", func(t *testing.T) {
		raw := &url.Error{
			Op:  "Get",
			URL: "https://github.com/download?jwt=outer-secret",
			Err: fmt.Errorf("redirect blocked: %w", fmt.Errorf("invalid archive_url: %w", &url.Error{
				Op:  "parse",
				URL: "https://release-assets.githubusercontent.com/slot.tar.gz?sig=inner-secret",
				Err: errors.New("invalid port"),
			})),
		}
		got := sanitizeSlotDownloadError(raw)
		if strings.Contains(got, "outer-secret") || strings.Contains(got, "inner-secret") || strings.Contains(got, "jwt=") || strings.Contains(got, "sig=") {
			t.Fatalf("sanitizeSlotDownloadError leaked nested URL tokens: %q", got)
		}
		if !strings.Contains(got, "invalid port") {
			t.Fatalf("sanitizeSlotDownloadError lost innermost cause: %q", got)
		}
	})

	t.Run("url.Error with nil inner Err never falls back to raw URL", func(t *testing.T) {
		raw := &url.Error{
			Op:  "Get",
			URL: "https://release-assets.githubusercontent.com/slot.tar.gz?jwt=secret-token&sig=deadbeef",
			Err: nil,
		}
		got := sanitizeSlotDownloadError(raw)
		if strings.Contains(got, "secret-token") || strings.Contains(got, "deadbeef") || strings.Contains(got, "release-assets") {
			t.Fatalf("sanitizeSlotDownloadError leaked URL when Err == nil: %q", got)
		}
		if got != "Get: request error" {
			t.Fatalf("unexpected nil-Err sanitized string: %q", got)
		}
	})

	t.Run("embedded URLs in plain error messages strip userinfo, query, and fragment", func(t *testing.T) {
		raw := errors.New("upstream rejected https://user:pass@release-assets.githubusercontent.com/slot.tar.gz?jwt=secret-token#frag.")
		got := sanitizeSlotDownloadError(raw)
		for _, forbidden := range []string{"user:pass", "secret-token", "jwt=", "#frag"} {
			if strings.Contains(got, forbidden) {
				t.Fatalf("sanitizeSlotDownloadError leaked %q in %q", forbidden, got)
			}
		}
		if !strings.Contains(got, "https://release-assets.githubusercontent.com/slot.tar.gz.") {
			t.Fatalf("expected sanitized host/path to remain, got: %q", got)
		}
	})
}
