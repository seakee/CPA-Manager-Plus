package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
	"testing/fstest"
	"time"

	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/config"
	bootstrap "github.com/seakee/cpa-manager-plus/apps/manager-server/internal/domain/bootstrap"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/http/controller/freshbootstrap"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/http/fullweb"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/httpapi"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/repository/freshstore"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/service/bootstrapdiscovery"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/service/fresh"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/service/freshrouting"
	"github.com/seakee/cpa-manager-plus/apps/manager-server/internal/service/legacypreflight"
)

func reserveLoopbackAddr(t *testing.T) string {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := ln.Addr().String()
	_ = ln.Close()
	return addr
}

type unreadableIndexFS struct{}

func (unreadableIndexFS) Open(name string) (fs.File, error) {
	if name != "index.html" {
		return nil, fs.ErrNotExist
	}
	return unreadableIndexFile{}, nil
}

type unreadableIndexFile struct{}

func (unreadableIndexFile) Stat() (fs.FileInfo, error) { return unreadableIndexInfo{}, nil }
func (unreadableIndexFile) Read([]byte) (int, error) {
	return 0, errors.New("simulated index read failure")
}
func (unreadableIndexFile) Close() error { return nil }

type unreadableIndexInfo struct{ fs.FileInfo }

func (unreadableIndexInfo) Name() string      { return "index.html" }
func (unreadableIndexInfo) Size() int64       { return 32 }
func (unreadableIndexInfo) Mode() fs.FileMode { return 0o444 }
func (unreadableIndexInfo) IsDir() bool       { return false }

// TestRealIngressWithProductionStartupAndFreshHandlers verifies across the real
// cpamp-ingress subprocess and production Manager startup/Fresh handlers that
// /console redirects with 303 only when Manager's Bootstrap UI actually answers
// 200, and stays closed (503, no Location) during unready, unstaged-shell,
// BeginWritableStartup/store-failure, and corrupted-Fresh-store states.
func TestRealIngressWithProductionStartupAndFreshHandlers(t *testing.T) {
	_, source, _, _ := runtime.Caller(0)
	ingressDir := filepath.Clean(filepath.Join(filepath.Dir(source), "../../..", "ingress"))
	work := t.TempDir()
	binary := filepath.Join(work, "cpamp-ingress")
	build := exec.Command("go", "build", "-o", binary, "./cmd/cpamp-ingress")
	build.Dir = ingressDir
	if out, err := build.CombinedOutput(); err != nil {
		t.Fatalf("build cpamp-ingress: %v\n%s", err, out)
	}

	startup := newStartupHTTPHandler(bootstrapdiscovery.Unavailable())
	manager := httptest.NewServer(startup)
	defer manager.Close()

	var gatewayHits int
	gateway := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		gatewayHits++
		w.WriteHeader(http.StatusOK)
	}))
	defer gateway.Close()

	ingressAddr := reserveLoopbackAddr(t)
	controlAddr := reserveLoopbackAddr(t)
	origin := "http://" + ingressAddr

	proc := exec.Command(binary)
	proc.Env = append(os.Environ(),
		"CPAMP_INGRESS_ADDR="+ingressAddr,
		"CPAMP_INGRESS_CONTROL_ADDR="+controlAddr,
		"CPAMP_MANAGER_URL="+manager.URL,
		"CPAMP_GATEWAY_URL="+gateway.URL,
	)
	proc.Stdout = io.Discard
	proc.Stderr = io.Discard
	if err := proc.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() {
		if proc.Process != nil {
			_ = proc.Process.Kill()
			_ = proc.Wait()
		}
	}()

	started := false
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		resp, err := http.Get(origin + bootstrap.FixedLivenessPath)
		if err == nil {
			_ = resp.Body.Close()
			started = true
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if !started {
		t.Fatal("cpamp-ingress did not start listening")
	}

	noRedirect := &http.Client{
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	browserAccept := "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"

	doRawHeaders := func(method, path string, headers map[string]string) (int, http.Header, string) {
		t.Helper()
		req, err := http.NewRequest(method, origin+path, nil)
		if err != nil {
			t.Fatal(err)
		}
		for k, v := range headers {
			req.Header.Set(k, v)
		}
		resp, err := noRedirect.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		body, err := io.ReadAll(resp.Body)
		if err != nil {
			t.Fatal(err)
		}
		return resp.StatusCode, resp.Header, string(body)
	}

	doRaw := func(method, path, accept string) (int, http.Header, string) {
		t.Helper()
		var hdr map[string]string
		if accept != "" {
			hdr = map[string]string{"Accept": accept}
		}
		return doRawHeaders(method, path, hdr)
	}

	assertClosed503 := func(stage string) {
		t.Helper()
		for _, tc := range []struct {
			method string
			path   string
		}{
			{http.MethodGet, "/console"},
			{http.MethodGet, "/"},
			{http.MethodHead, "/"},
			{http.MethodGet, "/management.html"},
			{http.MethodHead, "/management.html"},
		} {
			code, hdr, _ := doRawHeaders(tc.method, tc.path, map[string]string{
				"Accept":         browserAccept,
				"Sec-Fetch-Mode": "navigate",
			})
			if code != http.StatusServiceUnavailable || hdr.Get("Location") != "" {
				t.Fatalf("%s: %s %s = %d Location=%q, want 503 without redirect", stage, tc.method, tc.path, code, hdr.Get("Location"))
			}
		}
	}

	assertRedirectReaches200UI := func(stage string) {
		t.Helper()
		for _, tc := range []struct {
			method  string
			path    string
			headers map[string]string
		}{
			{http.MethodGet, "/console", map[string]string{"Accept": browserAccept}},
			{http.MethodGet, "/", map[string]string{"Accept": "text/html,application/xhtml+xml", "Sec-Fetch-Mode": "navigate"}},
			{http.MethodGet, "/", map[string]string{"Accept": browserAccept}},
			{http.MethodHead, "/", map[string]string{"Accept": "text/html,application/xhtml+xml", "Sec-Fetch-Mode": "navigate"}},
			{http.MethodGet, "/management.html", map[string]string{"Accept": "text/html,application/xhtml+xml", "Sec-Fetch-Mode": "navigate"}},
			{http.MethodGet, "/management.html", map[string]string{"Accept": browserAccept}},
			{http.MethodHead, "/management.html", map[string]string{"Accept": "text/html,application/xhtml+xml", "Sec-Fetch-Mode": "navigate"}},
		} {
			code, hdr, body := doRawHeaders(tc.method, tc.path, tc.headers)
			if code != http.StatusSeeOther || hdr.Get("Location") != bootstrap.FixedBootstrapUIPath || hdr.Get("Cache-Control") != "no-store" {
				t.Fatalf("%s: %s %s = %d Location=%q Cache-Control=%q, want 303 %q no-store",
					stage, tc.method, tc.path, code, hdr.Get("Location"), hdr.Get("Cache-Control"), bootstrap.FixedBootstrapUIPath)
			}
			if tc.method == http.MethodHead && body != "" {
				t.Fatalf("%s: HEAD %s returned unexpected body %q", stage, tc.path, body)
			}
			uiCode, uiHdr, uiBody := doRaw(http.MethodGet, hdr.Get("Location"), browserAccept)
			if uiCode != http.StatusOK || uiHdr.Get("X-CPAMP-Route-Owner") != "manager" || !strings.Contains(uiBody, `{"state":"bootstrap","bootstrap":true}`) {
				t.Fatalf("%s: 303 target %q returned status=%d owner=%q body=%q",
					stage, hdr.Get("Location"), uiCode, uiHdr.Get("X-CPAMP-Route-Owner"), uiBody)
			}
		}
		nonHTMLCode, nonHTMLHdr, _ := doRaw(http.MethodGet, "/console", "*/*")
		if nonHTMLCode != http.StatusServiceUnavailable || nonHTMLHdr.Get("Location") != "" {
			t.Fatalf("%s: non-HTML GET /console = %d Location=%q, want 503", stage, nonHTMLCode, nonHTMLHdr.Get("Location"))
		}
		for _, tc := range []struct {
			method  string
			path    string
			headers map[string]string
		}{
			{http.MethodGet, "/", nil},
			{http.MethodGet, "/management.html", nil},
			{http.MethodGet, "/", map[string]string{"Accept": "*/*"}},
			{http.MethodGet, "/management.html", map[string]string{"Accept": "*/*"}},
			{http.MethodGet, "/", map[string]string{"Accept": "application/json"}},
			{http.MethodGet, "/management.html", map[string]string{"Accept": "application/json"}},
			{http.MethodGet, "/", map[string]string{"Accept": "application/json", "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "empty"}},
			{http.MethodGet, "/management.html", map[string]string{"Accept": "*/*", "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "empty"}},
			{http.MethodGet, "/management.html", map[string]string{"Accept": browserAccept, "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Dest": "empty"}},
			{http.MethodGet, "/", map[string]string{"Accept": browserAccept, "Sec-Fetch-Mode": "cors"}},
			{http.MethodGet, "/management.html", map[string]string{"Accept": browserAccept, "Sec-Fetch-Mode": "same-origin"}},
			{http.MethodPost, "/", map[string]string{"Accept": browserAccept}},
			{http.MethodPost, "/management.html", map[string]string{"Accept": browserAccept}},
			{http.MethodGet, "/%6danagement.html", map[string]string{"Accept": browserAccept, "Sec-Fetch-Mode": "navigate"}},
		} {
			nonHTMLCode, nonHTMLHdr, _ := doRawHeaders(tc.method, tc.path, tc.headers)
			if nonHTMLCode != http.StatusNotFound || nonHTMLHdr.Get("Location") != "" || nonHTMLHdr.Get("Cache-Control") != "no-store" {
				t.Fatalf("%s: non-HTML %s %s hdr=%v = %d Location=%q Cache-Control=%q, want 404 no-store without redirect",
					stage, tc.method, tc.path, tc.headers, nonHTMLCode, nonHTMLHdr.Get("Location"), nonHTMLHdr.Get("Cache-Control"))
			}
		}
	}

	// 1. Initial unready startupHTTPHandler (readOnlyDiscovery off): /ui is 404, /console stays 503.
	if uiCode, _, _ := doRaw(http.MethodGet, bootstrap.FixedBootstrapUIPath, browserAccept); uiCode != http.StatusNotFound {
		t.Fatalf("unready startup UI = %d, want 404", uiCode)
	}
	assertClosed503("unready startup listener")

	// 2. EnableReadOnlyDiscovery with empty shell (simulating missing bundle where /ui is 404): stays 503.
	pristineDir := filepath.Join(work, "pristine")
	if err := os.MkdirAll(pristineDir, 0o700); err != nil {
		t.Fatal(err)
	}
	pristinePaths := legacypreflight.DefaultPaths(filepath.Join(pristineDir, "manager.sqlite"))
	pristinePaths.Config = filepath.Join(pristineDir, "config.json")
	startup.projectionMu.Lock()
	startup.readOnlyShell = fullweb.BootstrapHandler{Dist: fstest.MapFS{}}
	startup.projectionMu.Unlock()
	startup.EnableReadOnlyDiscovery(pristinePaths, legacypreflight.Options{}, 5*time.Second)
	if uiCode, _, _ := doRaw(http.MethodGet, bootstrap.FixedBootstrapUIPath, browserAccept); uiCode != http.StatusNotFound {
		t.Fatalf("empty-bundle startup UI = %d, want 404", uiCode)
	}
	assertClosed503("readOnlyDiscovery enabled without usable shell bundle")

	startup.projectionMu.Lock()
	startup.readOnlyShell = fullweb.BootstrapHandler{Dist: unreadableIndexFS{}}
	startup.projectionMu.Unlock()
	if uiCode, _, _ := doRaw(http.MethodGet, bootstrap.FixedBootstrapUIPath, browserAccept); uiCode != http.StatusNotFound {
		t.Fatalf("unreadable-index startup UI = %d, want 404", uiCode)
	}
	assertClosed503("readOnlyDiscovery with Open+Stat ok but Read-failing index.html")
	// 3. Attach production fullweb.BootstrapHandler with packaged-shape HTML: pristine /console -> 303 -> 200 UI.
	realShell := fullweb.BootstrapHandler{
		Dist: fstest.MapFS{
			"index.html":               {Data: []byte(`<!doctype html><html><body><div id="root"></div><script type="module" src="./assets/index-AbCd1234.js"></script><script>window.__CPAMP__=__CPAMP_ROUTING_CONTEXT__;</script></body></html>`)},
			"assets/index-AbCd1234.js": {Data: []byte(`console.log("bootstrap");`)},
		},
	}
	startup.projectionMu.Lock()
	startup.readOnlyShell = realShell
	startup.projectionMu.Unlock()
	if discCode, _, discBody := doRaw(http.MethodGet, bootstrap.FixedBootstrapDiscoveryPath, "application/json"); discCode != http.StatusOK || !strings.Contains(discBody, `"reason":"fresh_claim_required"`) {
		t.Fatalf("pristine discovery = %d %s", discCode, discBody)
	}
	assertRedirectReaches200UI("pristine readOnlyDiscovery")

	// 4. BeginWritableStartup (including post-admission Store.Open failure diagnostic state): /ui is 404, /console returns to 503.
	startup.BeginWritableStartup()
	if uiCode, _, _ := doRaw(http.MethodGet, bootstrap.FixedBootstrapUIPath, browserAccept); uiCode != http.StatusNotFound {
		t.Fatalf("writable-transition UI = %d, want 404", uiCode)
	}
	assertClosed503("BeginWritableStartup / failed-store diagnostics")

	// 5. Recovery via EnableAdmittedDiscovery (SurfaceUpgradeOnly): /console recovers to 303 -> 200 UI.
	startup.EnableAdmittedDiscovery(pristinePaths, legacypreflight.Options{}, 5*time.Second, legacypreflight.Report{
		SourceKind: legacypreflight.SourceKindUpgradedLegacy,
	})
	assertRedirectReaches200UI("admitted Upgrade-only discovery recovery")

	// 6. Fresh store takeover before routing/prepare, store failure, and recovery.
	freshDir := filepath.Join(work, "fresh")
	if err := os.MkdirAll(freshDir, 0o700); err != nil {
		t.Fatal(err)
	}
	freshPaths := legacypreflight.DefaultPaths(filepath.Join(freshDir, "manager.sqlite"))
	freshPaths.Config = filepath.Join(freshDir, "config.json")
	opened, err := fresh.Open(t.Context(), freshPaths, fresh.OpenOptions{Initialize: true, AdminKey: strategyTestAdmin})
	if err != nil {
		t.Fatal(err)
	}
	defer opened.Close()
	app := newFreshApplication(opened, config.Config{}, nil)
	fixedHandler := app.fixed.(freshbootstrap.Handler)
	fixedHandler.Shell = realShell
	app.fixed = fixedHandler
	startup.SetFreshHandler(app)
	assertRedirectReaches200UI("Fresh store takeover before routing/prepare")
	for _, tc := range []struct {
		method string
		path   string
	}{
		{http.MethodGet, "/"},
		{http.MethodHead, "/"},
		{http.MethodGet, "/management.html"},
		{http.MethodHead, "/management.html"},
	} {
		req, _ := http.NewRequest(tc.method, manager.URL+tc.path, nil)
		req.Header.Set("Accept", browserAccept)
		req.Header.Set("Sec-Fetch-Mode", "navigate")
		resp, err := noRedirect.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		_ = resp.Body.Close()
		if resp.StatusCode != http.StatusSeeOther || resp.Header.Get("Location") != bootstrap.FixedBootstrapUIPath || resp.Header.Get("Cache-Control") != "no-store" {
			t.Fatalf("direct pre-commit usable-shell %s %s = %d Location=%q Cache-Control=%q, want 303 %q no-store",
				tc.method, tc.path, resp.StatusCode, resp.Header.Get("Location"), resp.Header.Get("Cache-Control"), bootstrap.FixedBootstrapUIPath)
		}
	}
	fixedHandler.Shell = fullweb.BootstrapHandler{Dist: unreadableIndexFS{}}
	app.fixed = fixedHandler
	startup.SetFreshHandler(app)
	if uiCode, _, _ := doRaw(http.MethodGet, bootstrap.FixedBootstrapUIPath, browserAccept); uiCode != http.StatusNotFound {
		t.Fatalf("unreadable-index Fresh UI = %d, want 404", uiCode)
	}
	assertClosed503("Fresh pre-prepare with Open+Stat ok but Read-failing index.html")
	fixedHandler.Shell = realShell
	app.fixed = fixedHandler
	startup.SetFreshHandler(app)

	var savedOperation string
	if err := opened.DB.QueryRow("SELECT value FROM settings WHERE key='fresh_operation_v1'").Scan(&savedOperation); err != nil {
		t.Fatal(err)
	}
	if _, err := opened.DB.Exec("UPDATE settings SET value='{}' WHERE key='fresh_operation_v1'"); err != nil {
		t.Fatal(err)
	}
	assertClosed503("damaged Fresh operation record")

	if _, err := opened.DB.Exec("UPDATE settings SET value=? WHERE key='fresh_operation_v1'", savedOperation); err != nil {
		t.Fatal(err)
	}
	assertRedirectReaches200UI("recovered Fresh operation record")

	// 7. Prepared-but-uncommitted Fresh routing pushed into active Ingress still gates redirects on live shell readiness
	// and keeps non-HTML / encoded legacy entry aliases closed (404 + no-store).
	rec, err := app.store.Load(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	updated, err := app.store.Update(t.Context(), rec.Operation.Identity, rec.Operation.Revision, func(r *freshstore.Record) error {
		r.Operation.Routing.OperationID = r.Operation.Identity.OperationID
		r.Operation.Routing.Revision = 1
		r.Operation.Routing.Target = "/staged-console"
		r.Operation.Routing.Stage = bootstrap.PrefixRouteActivated
		r.Operation.Routing.Committed = false
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	driver, err := freshrouting.NewHTTPDriver(freshrouting.HTTPConfig{IngressControlURL: "http://" + controlAddr})
	if err != nil {
		t.Fatal(err)
	}
	if err := driver.Apply(t.Context(), freshrouting.StateFor(updated.Operation)); err != nil {
		t.Fatalf("apply prepared routing to cpamp-ingress: %v", err)
	}
	assertRedirectReaches200UI("active-uncommitted Fresh routing with usable shell")

	fixedHandler.Shell = fullweb.BootstrapHandler{Dist: unreadableIndexFS{}}
	app.fixed = fixedHandler
	startup.SetFreshHandler(app)
	assertClosed503("active-uncommitted Fresh routing with unreadable index.html")
	if encCode, encHdr, _ := doRawHeaders(http.MethodGet, "/%6danagement.html", map[string]string{"Accept": browserAccept, "Sec-Fetch-Mode": "navigate"}); encCode != http.StatusNotFound || encHdr.Get("Location") != "" || encHdr.Get("Cache-Control") != "no-store" {
		t.Fatalf("active-uncommitted unreadable encoded alias = %d Location=%q Cache-Control=%q, want 404 no-store", encCode, encHdr.Get("Location"), encHdr.Get("Cache-Control"))
	}

	if gatewayHits != 0 {
		t.Fatalf("unexpected Gateway traffic during pre-commit transitions: %d", gatewayHits)
	}

	// 8. Verify direct Manager listener (freshApplication) cross-site & post-commit store-failure boundaries:
	// - pre-commit cross-site fetch / non-HTML on / and /management.html -> 404 (never 403)
	// - pre-commit unreadable shell on / and /management.html -> 404 on direct listener, 503 on Ingress
	// - post-commit (even after simulated store failure) -> 404 (never 503 or 403)
	for _, tc := range []struct {
		method  string
		path    string
		headers map[string]string
	}{
		{http.MethodGet, "/", map[string]string{"Accept": "application/json", "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "empty"}},
		{http.MethodGet, "/management.html", map[string]string{"Accept": "*/*", "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "empty"}},
		{http.MethodGet, "/management.html", map[string]string{"Accept": browserAccept, "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Dest": "empty"}},
		{http.MethodGet, "/", map[string]string{"Accept": browserAccept, "Sec-Fetch-Mode": "navigate"}},
		{http.MethodGet, "/management.html", map[string]string{"Accept": browserAccept, "Sec-Fetch-Mode": "navigate"}},
		{http.MethodGet, "/%6danagement.html", map[string]string{"Accept": browserAccept, "Sec-Fetch-Mode": "navigate"}},
	} {
		req, _ := http.NewRequest(tc.method, manager.URL+tc.path, nil)
		for k, v := range tc.headers {
			req.Header.Set(k, v)
		}
		resp, err := noRedirect.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		_ = resp.Body.Close()
		if resp.StatusCode != http.StatusNotFound || resp.Header.Get("Location") != "" || resp.Header.Get("Cache-Control") != "no-store" {
			t.Fatalf("direct pre-commit %s %s hdr=%v = %d Location=%q Cache-Control=%q, want 404 no-store",
				tc.method, tc.path, tc.headers, resp.StatusCode, resp.Header.Get("Location"), resp.Header.Get("Cache-Control"))
		}
	}

	// Active-uncommitted with unreadable shell returns 404 for cross-site fetch through cpamp-ingress as well (never 403 or 503).
	for _, tc := range []struct {
		path    string
		headers map[string]string
	}{
		{"/", map[string]string{"Accept": "application/json", "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "empty"}},
		{"/management.html", map[string]string{"Accept": "*/*", "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "empty"}},
	} {
		code, hdr, _ := doRawHeaders(http.MethodGet, tc.path, tc.headers)
		if code != http.StatusNotFound || hdr.Get("Location") != "" || hdr.Get("Cache-Control") != "no-store" {
			t.Fatalf("ingress active-uncommitted cross-site %s = %d Location=%q Cache-Control=%q, want 404 no-store",
				tc.path, code, hdr.Get("Location"), hdr.Get("Cache-Control"))
		}
	}

	// Restore usable shell, commit routing on freshApplication, verify 404 both before and after simulated SQLite failure.
	fixedHandler.Shell = realShell
	app.fixed = fixedHandler
	startup.SetFreshHandler(app)
	committedRec, err := app.store.Update(t.Context(), updated.Operation.Identity, updated.Operation.Revision, func(r *freshstore.Record) error {
		r.Operation.Routing.Stage = bootstrap.PrefixCommitted
		r.Operation.Routing.Committed = true
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := driver.Apply(t.Context(), freshrouting.StateFor(committedRec.Operation)); err != nil {
		t.Fatalf("apply committed routing to cpamp-ingress: %v", err)
	}
	// Observe committed routing once (as canonical/authority does) to verify committed latch holds across a later SQLite error.
	if _, err := app.current(t.Context()); err != nil {
		t.Fatal(err)
	}
	if _, err := opened.DB.Exec("UPDATE settings SET value='{' WHERE key='fresh_operation_v1'"); err != nil {
		t.Fatal(err)
	}
	for _, base := range []string{origin, manager.URL} {
		for _, tc := range []struct {
			method  string
			path    string
			headers map[string]string
		}{
			{http.MethodGet, "/", map[string]string{"Accept": browserAccept, "Sec-Fetch-Mode": "navigate"}},
			{http.MethodHead, "/", map[string]string{"Accept": browserAccept, "Sec-Fetch-Mode": "navigate"}},
			{http.MethodGet, "/management.html", map[string]string{"Accept": browserAccept, "Sec-Fetch-Mode": "navigate"}},
			{http.MethodHead, "/management.html", map[string]string{"Accept": browserAccept, "Sec-Fetch-Mode": "navigate"}},
			{http.MethodGet, "/%6danagement.html", map[string]string{"Accept": browserAccept, "Sec-Fetch-Mode": "navigate"}},
			{http.MethodGet, "/", map[string]string{"Accept": "application/json", "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "empty"}},
			{http.MethodGet, "/management.html", map[string]string{"Accept": "*/*", "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "empty"}},
		} {
			req, _ := http.NewRequest(tc.method, base+tc.path, nil)
			for k, v := range tc.headers {
				req.Header.Set(k, v)
			}
			resp, err := noRedirect.Do(req)
			if err != nil {
				t.Fatalf("post-commit store-failure %s %s%s: %v", tc.method, base, tc.path, err)
			}
			_ = resp.Body.Close()
			if resp.StatusCode != http.StatusNotFound || resp.Header.Get("Location") != "" || resp.Header.Get("Cache-Control") != "no-store" {
				t.Fatalf("post-commit store-failure %s %s%s = %d Location=%q Cache-Control=%q, want 404 no-store",
					tc.method, base, tc.path, resp.StatusCode, resp.Header.Get("Location"), resp.Header.Get("Cache-Control"))
			}
		}
	}
}

// TestRealIngressAndUpgradeCanonicalServerCloseRootAndManagementAfterCutover verifies
// end-to-end across a real cpamp-ingress subprocess and upgradeCanonicalServer that
// once upgrade routing is committed to a custom controlBasePath, / and /management.html
// stay closed with 404 even for browser HTML navigations and never leak controlBasePath.
func TestRealIngressAndUpgradeCanonicalServerCloseRootAndManagementAfterCutover(t *testing.T) {
	_, source, _, _ := runtime.Caller(0)
	ingressDir := filepath.Clean(filepath.Join(filepath.Dir(source), "../../..", "ingress"))
	work := t.TempDir()
	binary := filepath.Join(work, "cpamp-ingress")
	build := exec.Command("go", "build", "-o", binary, "./cmd/cpamp-ingress")
	build.Dir = ingressDir
	if out, err := build.CombinedOutput(); err != nil {
		t.Fatalf("build cpamp-ingress: %v\n%s", err, out)
	}

	const customControl = "/custom-v2-console"
	const customInference = "/custom-v2-inference"
	st, cfg, adminKey := seedCompletedManagedUpgradeStore(t, customControl, customInference)

	prevDist := testUpgradeFullWebDist
	testUpgradeFullWebDist = fstest.MapFS{
		"index.html": {Data: []byte(`<!doctype html><html><body><div id="root"></div><script>window.__CPAMP__=__CPAMP_ROUTING_CONTEXT__;</script></body></html>`)},
	}
	t.Cleanup(func() { testUpgradeFullWebDist = prevDist })

	ingressAddr := reserveLoopbackAddr(t)
	controlAddr := reserveLoopbackAddr(t)
	origin := "http://" + ingressAddr
	t.Setenv("CPAMP_INGRESS_CONTROL_URL", "http://"+controlAddr)
	t.Setenv("CPAMP_PUBLIC_ORIGIN", origin)

	startup := newStartupHTTPHandler(bootstrapdiscovery.Unavailable())
	manager := httptest.NewServer(startup)
	defer manager.Close()

	gateway := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer gateway.Close()

	proc := exec.Command(binary)
	proc.Env = append(os.Environ(),
		"CPAMP_INGRESS_ADDR="+ingressAddr,
		"CPAMP_INGRESS_CONTROL_ADDR="+controlAddr,
		"CPAMP_MANAGER_URL="+manager.URL,
		"CPAMP_GATEWAY_URL="+gateway.URL,
	)
	proc.Stdout = io.Discard
	proc.Stderr = io.Discard
	if err := proc.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() {
		if proc.Process != nil {
			_ = proc.Process.Kill()
			_ = proc.Wait()
		}
	}()

	started := false
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		resp, err := http.Get(origin + bootstrap.FixedLivenessPath)
		if err == nil {
			_ = resp.Body.Close()
			started = true
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if !started {
		t.Fatal("cpamp-ingress did not start listening")
	}

	ctx, cancel := context.WithCancel(context.Background())
	serverApp := httpapi.New(cfg, st, nil)
	var canonical *upgradeCanonicalServer
	defer func() {
		cancel()
		if canonical != nil {
			canonical.Wait()
		}
	}()
	if err := attachCompletedUpgradeRouting(ctx, cfg, st, serverApp, nil, upgradeCanonicalDependencies{
		Startup:      startup,
		CanonicalOut: &canonical,
	}); err != nil {
		t.Fatalf("attachCompletedUpgradeRouting: %v", err)
	}

	noRedirect := &http.Client{
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	// Wait for the canonical control base path to converge in cpamp-ingress.
	converged := false
	deadline = time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		req, _ := http.NewRequest(http.MethodGet, origin+customControl+"/api/v2/operation", nil)
		req.Header.Set("Authorization", "Bearer "+adminKey)
		resp, err := noRedirect.Do(req)
		if err == nil {
			_ = resp.Body.Close()
			if resp.StatusCode == http.StatusOK {
				converged = true
				break
			}
		}
		time.Sleep(20 * time.Millisecond)
	}
	if !converged {
		t.Fatal("custom controlBasePath did not converge on cpamp-ingress")
	}

	for _, base := range []string{origin, manager.URL} {
		for _, tc := range []struct {
			method  string
			path    string
			headers map[string]string
		}{
			{http.MethodGet, "/", map[string]string{"Accept": "text/html,application/xhtml+xml", "Sec-Fetch-Mode": "navigate"}},
			{http.MethodHead, "/", map[string]string{"Accept": "text/html,application/xhtml+xml", "Sec-Fetch-Mode": "navigate"}},
			{http.MethodGet, "/management.html", map[string]string{"Accept": "text/html,application/xhtml+xml", "Sec-Fetch-Mode": "navigate"}},
			{http.MethodHead, "/management.html", map[string]string{"Accept": "text/html,application/xhtml+xml", "Sec-Fetch-Mode": "navigate"}},
			{http.MethodGet, "/%6danagement.html", map[string]string{"Accept": "text/html,application/xhtml+xml", "Sec-Fetch-Mode": "navigate"}},
			{http.MethodGet, "/", map[string]string{"Accept": "application/json"}},
			{http.MethodGet, "/management.html", map[string]string{"Accept": "*/*"}},
		} {
			req, err := http.NewRequest(tc.method, base+tc.path, nil)
			if err != nil {
				t.Fatal(err)
			}
			for k, v := range tc.headers {
				req.Header.Set(k, v)
			}
			resp, err := noRedirect.Do(req)
			if err != nil {
				t.Fatalf("%s %s%s: %v", tc.method, base, tc.path, err)
			}
			bodyBytes, _ := io.ReadAll(resp.Body)
			_ = resp.Body.Close()
			if resp.StatusCode != http.StatusNotFound || resp.Header.Get("Location") != "" {
				t.Fatalf("post-cutover %s %s%s = %d Location=%q, want 404 without redirect",
					tc.method, base, tc.path, resp.StatusCode, resp.Header.Get("Location"))
			}
			if got := resp.Header.Get("Cache-Control"); got != "no-store" {
				t.Fatalf("post-cutover %s %s%s Cache-Control=%q, want no-store", tc.method, base, tc.path, got)
			}
			if strings.Contains(string(bodyBytes), customControl) {
				t.Fatalf("post-cutover %s %s%s leaked controlBasePath %q in body %q", tc.method, base, tc.path, customControl, string(bodyBytes))
			}
		}
	}
}

func TestFreshDriverLoopbackPublicURLFallback(t *testing.T) {
	state := freshrouting.State{
		InstallationID: "install-1",
		Generation:     "gen-1",
		OperationID:    "fresh-op-1",
		Revision:       1,
		Target:         "/console-a",
	}
	newVerifyServer := func(t *testing.T, hits *atomic.Int32, healthy bool) *httptest.Server {
		t.Helper()
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			hits.Add(1)
			if !healthy {
				http.NotFound(w, r)
				return
			}
			w.Header().Set("X-CPAMP-Route-Owner", "manager")
			switch r.URL.Path {
			case state.Target:
				w.Header().Set("Content-Type", "text/html")
				_, _ = io.WriteString(w, `<div id="root"></div><script src="`+state.Target+`/assets/index-AbCd1234.js"></script>`)
			case state.Target + "/assets/index-AbCd1234.js":
				w.Header().Set("Content-Type", "application/javascript")
				_, _ = io.WriteString(w, "console.log('ok')")
			case state.Target + "/api/v2/bootstrap/identity":
				w.Header().Set("Content-Type", "application/json")
				_ = json.NewEncoder(w).Encode(state)
			default:
				w.Header().Set("X-CPAMP-Route-Owner", "gateway")
				w.WriteHeader(http.StatusServiceUnavailable)
			}
		}))
		t.Cleanup(srv.Close)
		return srv
	}

	var loopbackHits, proxyHits atomic.Int32
	loopbackSrv := newVerifyServer(t, &loopbackHits, true)
	brokenProxySrv := newVerifyServer(t, &proxyHits, false)

	t.Run("empty-public-origin-uses-ingress-loopback-url", func(t *testing.T) {
		loopbackHits.Store(0)
		t.Setenv("CPAMP_INGRESS_CONTROL_URL", loopbackSrv.URL)
		t.Setenv("CPAMP_PUBLIC_ORIGIN", "")
		t.Setenv("CPAMP_INGRESS_PUBLIC_URL", loopbackSrv.URL)
		d := freshDriver(config.Config{})
		if d == nil {
			t.Fatal("expected non-nil freshDriver")
		}
		if err := d.Verify(context.Background(), state); err != nil {
			t.Fatalf("Verify with loopback fallback failed: %v", err)
		}
		if loopbackHits.Load() == 0 {
			t.Fatal("expected loopback Ingress public URL to be probed")
		}
	})

	t.Run("explicit-public-origin-overrides-loopback-and-fails-closed", func(t *testing.T) {
		loopbackHits.Store(0)
		proxyHits.Store(0)
		t.Setenv("CPAMP_INGRESS_CONTROL_URL", loopbackSrv.URL)
		t.Setenv("CPAMP_PUBLIC_ORIGIN", brokenProxySrv.URL)
		t.Setenv("CPAMP_INGRESS_PUBLIC_URL", loopbackSrv.URL)
		d := freshDriver(config.Config{})
		if d == nil {
			t.Fatal("expected non-nil freshDriver")
		}
		if err := d.Verify(context.Background(), state); !errors.Is(err, freshrouting.ErrUnverified) {
			t.Fatalf("Verify with broken explicit CPAMP_PUBLIC_ORIGIN = %v, want ErrUnverified", err)
		}
		if proxyHits.Load() == 0 || loopbackHits.Load() != 0 {
			t.Fatalf("expected only explicit CPAMP_PUBLIC_ORIGIN probed: proxyHits=%d loopbackHits=%d", proxyHits.Load(), loopbackHits.Load())
		}
	})

	t.Run("malformed-explicit-public-origin-never-falls-back-to-loopback", func(t *testing.T) {
		for _, bad := range []string{" ", "ftp://example.com", "http://example.com/with-path"} {
			t.Setenv("CPAMP_INGRESS_CONTROL_URL", loopbackSrv.URL)
			t.Setenv("CPAMP_PUBLIC_ORIGIN", bad)
			t.Setenv("CPAMP_INGRESS_PUBLIC_URL", loopbackSrv.URL)
			if d := freshDriver(config.Config{}); d != nil {
				t.Fatalf("malformed CPAMP_PUBLIC_ORIGIN %q unexpectedly produced driver", bad)
			}
		}
	})

	t.Run("both-empty-keeps-verify-blocked", func(t *testing.T) {
		t.Setenv("CPAMP_INGRESS_CONTROL_URL", loopbackSrv.URL)
		t.Setenv("CPAMP_PUBLIC_ORIGIN", "")
		t.Setenv("CPAMP_INGRESS_PUBLIC_URL", "")
		d := freshDriver(config.Config{})
		if d == nil {
			t.Fatal("expected non-nil control-only driver")
		}
		if err := d.Verify(context.Background(), state); !errors.Is(err, freshrouting.ErrBlocked) {
			t.Fatalf("Verify with both public URLs empty = %v, want ErrBlocked", err)
		}
	})
}
