package ingress

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func TestFreshPrivateProjectionRequiresCurrentManagerAuthorityAndRetainsFence(t *testing.T) {
	f := &FreshRoutes{}
	var authorized FreshRouteState
	h := f.ControlHandler(func(context.Context) (FreshRouteState, error) { return authorized, nil })
	s := FreshRouteState{InstallationID: "install", Generation: "gen", OperationID: "fresh-op", Revision: 1, Target: "/private-control"}
	put := func(state FreshRouteState) int {
		data, _ := json.Marshal(state)
		r := httptest.NewRequest("PUT", FreshRoutingControlPath, bytes.NewReader(data))
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w.Code
	}
	if put(s) != http.StatusConflict || f.Active() {
		t.Fatal("projection without Manager authority was accepted")
	}
	authorized = s
	if put(s) != http.StatusOK || !f.Matches(s.Target+"/api/v2/operation") || f.Matches(s.Target+"-alias") {
		t.Fatal("matching Manager checkpoint failed")
	}
	foreign := s
	foreign.OperationID = "new-prefix-operation"
	authorized = foreign
	if put(foreign) != http.StatusConflict {
		t.Fatal("foreign owner accepted")
	}
	foreign = s
	foreign.Generation = "new-gen"
	authorized = foreign
	if put(foreign) != http.StatusConflict {
		t.Fatal("foreign generation accepted")
	}
	foreign = s
	foreign.Target = "/other"
	authorized = foreign
	if put(foreign) != http.StatusConflict {
		t.Fatal("foreign target accepted")
	}
	s.Committed = true
	authorized = s
	if put(s) != http.StatusOK {
		t.Fatal("commit acknowledgement rejected")
	}
	s.Committed = false
	authorized = s
	if put(s) != http.StatusConflict {
		t.Fatal("retired state reopened")
	}
	for _, target := range []string{"/", "/v1", "/.well-known/cpamp-bootstrap/nested", "/health", "/internal", "/internal/routing", FreshRoutingControlPath, FreshRoutingAuthorityPath, "/other/../control", "/control%2falias", "/v8/management", "/v8/management/control"} {
		empty := &FreshRoutes{}
		bad := s
		bad.Target = target
		data, _ := json.Marshal(bad)
		r := httptest.NewRequest("PUT", FreshRoutingControlPath, bytes.NewReader(data))
		w := httptest.NewRecorder()
		empty.ControlHandler(func(context.Context) (FreshRouteState, error) { return bad, nil }).ServeHTTP(w, r)
		if w.Code != http.StatusBadRequest {
			t.Fatal(target, w.Code)
		}
	}
}

func TestFreshPublicGatewayClosedBeforeProjectionAndFixedNamespaceCaptured(t *testing.T) {
	var managerHits, gatewayHits int
	manager := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { managerHits++; w.WriteHeader(404) }))
	defer manager.Close()
	gateway := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { gatewayHits++; w.WriteHeader(200) }))
	defer gateway.Close()
	m, _ := url.Parse(manager.URL)
	g, _ := url.Parse(gateway.URL)
	routes := &FreshRoutes{}
	h := NewFreshHandler(routes, m, g, log.New(io.Discard, "", 0), nil)
	for _, p := range []string{FixedBootstrapDiscoveryPath, FixedBootstrapDiscoveryPath + "/ui", FixedBootstrapDiscoveryPath + "/assets/a-AbCd1234.js", FixedBootstrapDiscoveryPath + "/api/v2/admin/commit", FixedBootstrapDiscoveryPath + "/unknown", FixedBootstrapDiscoveryPath + "%2funknown", FixedBootstrapDiscoveryPath + "%252funknown"} {
		r := httptest.NewRequest("POST", p, nil)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != 404 || w.Header().Get("X-CPAMP-Route-Owner") != "manager" {
			t.Fatal(p, w.Code)
		}
	}
	r := httptest.NewRequest("GET", "/v1/models", nil)
	r.Header.Set("Authorization", "Bearer admin-or-management-secret")
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != 503 || w.Header().Get("X-CPAMP-Route-Owner") != "gateway" || gatewayHits != 0 {
		t.Fatal("Gateway forwarded before the first Fresh projection")
	}
	// Once the Fresh operation publishes its routing projection, product
	// initialization and a running CPA still do not prove data-plane client
	// authentication. Keep Gateway closed until a later qualified consumer.
	routes.state = FreshRouteState{InstallationID: "i", Generation: "g", OperationID: "op", Revision: 1, Target: "/private", Committed: true}
	w = httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != 503 || gatewayHits != 0 {
		t.Fatal("Fresh routing ownership activated Gateway")
	}
	if managerHits != 7 {
		t.Fatal(managerHits)
	}
}

func TestOnlyExplicitLegacyManagerAllowsGatewayWithoutFreshProjection(t *testing.T) {
	manager := httptest.NewServer(http.NotFoundHandler())
	defer manager.Close()
	hits := 0
	gateway := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { hits++; w.WriteHeader(http.StatusOK) }))
	defer gateway.Close()
	m, _ := url.Parse(manager.URL)
	g, _ := url.Parse(gateway.URL)
	routes := &FreshRoutes{}
	legacy := false
	h := NewFreshHandler(routes, m, g, log.New(io.Discard, "", 0), func(context.Context) bool { return legacy })
	check := func(want, wantHits int) {
		t.Helper()
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest("GET", "/v1/models", nil))
		if w.Code != want || hits != wantHits {
			t.Fatal(w.Code, hits)
		}
	}
	check(503, 0)
	legacy = true
	check(200, 1)
	routes.state = FreshRouteState{OperationID: "fresh-operation"}
	check(503, 1)
}

func TestPreCommitBrowserNavigationRedirectsToBootstrapUI(t *testing.T) {
	var managerProxyHits, gatewayHits int
	bootstrapUI := FixedBootstrapDiscoveryPath + "/ui"
	uiAvailable := false
	authorityStatus := http.StatusNotFound
	authorityBody := ""
	manager := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case FreshRoutingAuthorityPath:
			if authorityBody != "" {
				w.Header().Set("Content-Type", "application/json")
			}
			w.WriteHeader(authorityStatus)
			if authorityBody != "" {
				_, _ = io.WriteString(w, authorityBody)
			}
		case bootstrapUI:
			if !uiAvailable {
				http.NotFound(w, r)
				return
			}
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.WriteHeader(http.StatusOK)
			_, _ = io.WriteString(w, "<!doctype html><div id=\"root\"></div>")
		default:
			managerProxyHits++
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer manager.Close()
	gateway := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		gatewayHits++
		w.WriteHeader(http.StatusOK)
	}))
	defer gateway.Close()
	m, _ := url.Parse(manager.URL)
	g, _ := url.Parse(gateway.URL)
	routes := &FreshRoutes{}
	legacy := false
	h := NewFreshHandler(routes, m, g, log.New(io.Discard, "", 0), func(context.Context) bool { return legacy })

	do := func(method, target string, headers map[string]string) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, target, nil)
		for k, v := range headers {
			req.Header.Set(k, v)
		}
		if host, ok := headers["Host"]; ok {
			req.Host = host
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	browserAccept := "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8"

	// Constructor default without EnablePreFreshPosture fails closed (503, no Location).
	if rec := do(http.MethodGet, "/console", map[string]string{"Accept": browserAccept}); rec.Code != http.StatusServiceUnavailable || rec.Header().Get("Location") != "" {
		t.Fatalf("default posture without EnablePreFreshPosture = %d Location=%q, want 503 without redirect", rec.Code, rec.Header().Get("Location"))
	}

	// Wire posture reading Manager's private authority over HTTP; bare 404 keeps 503.
	h.EnablePreFreshPosture(func(ctx context.Context) PreFreshPosture {
		if legacy {
			return PreFreshLegacyGateway
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, manager.URL+FreshRoutingAuthorityPath, nil)
		if err != nil {
			return PreFreshPendingClosed
		}
		res, err := manager.Client().Do(req)
		if err != nil {
			return PreFreshPendingClosed
		}
		defer res.Body.Close()
		if res.StatusCode == http.StatusNotFound && recContentTypeJSON(res.Header.Get("Content-Type")) {
			var sig struct {
				BootstrapUI bool `json:"bootstrapUI"`
			}
			if json.NewDecoder(res.Body).Decode(&sig) == nil && sig.BootstrapUI {
				return PreFreshBootstrap
			}
		}
		return PreFreshPendingClosed
	})
	if rec := do(http.MethodGet, "/console", map[string]string{"Accept": browserAccept}); rec.Code != http.StatusServiceUnavailable || rec.Header().Get("Location") != "" {
		t.Fatalf("bare 404 authority navigation = %d Location=%q, want 503 without redirect", rec.Code, rec.Header().Get("Location"))
	}

	// Enable positive Bootstrap UI availability on Manager so 303 correlates with a 200 UI target.
	uiAvailable = true
	authorityBody = `{"bootstrapUI":true}`
	for _, tc := range []struct {
		name    string
		method  string
		target  string
		headers map[string]string
	}{
		{
			name:    "browser-get-console",
			method:  http.MethodGet,
			target:  "/console",
			headers: map[string]string{"Accept": browserAccept},
		},
		{
			name:    "browser-head-console",
			method:  http.MethodHead,
			target:  "/console",
			headers: map[string]string{"Accept": "text/html"},
		},
		{
			name:    "browser-get-console-subpath",
			method:  http.MethodGet,
			target:  "/console/login",
			headers: map[string]string{"Accept": browserAccept},
		},
		{
			name:   "xhtml-first-navigate",
			method: http.MethodGet,
			target: "/console",
			headers: map[string]string{
				"Accept":         "application/xhtml+xml, text/html;q=0.9, */*;q=0.8",
				"Sec-Fetch-Mode": "navigate",
				"Sec-Fetch-Dest": "document",
			},
		},
		{
			name:   "untrusted-host-and-forwarding-headers",
			method: http.MethodGet,
			target: "/console",
			headers: map[string]string{
				"Accept":           "text/html",
				"Host":             "untrusted.example:9999",
				"X-Forwarded-Host": "other.example",
				"Forwarded":        "host=other.example;proto=https",
			},
		},
		{
			name:    "quoted-param-containing-q-zero-with-positive-html-weight",
			method:  http.MethodGet,
			target:  "/console",
			headers: map[string]string{"Accept": `text/html;profile="a;q=0,b";q=0.9, application/json;q=0.5`},
		},
	} {
		t.Run("pre-projection/"+tc.name, func(t *testing.T) {
			rec := do(tc.method, tc.target, tc.headers)
			if rec.Code != http.StatusSeeOther {
				t.Fatalf("status = %d, want %d", rec.Code, http.StatusSeeOther)
			}
			if got := rec.Header().Get("Location"); got != bootstrapUI {
				t.Fatalf("Location = %q, want %q", got, bootstrapUI)
			}
			if got := rec.Header().Get("Cache-Control"); got != "no-store" {
				t.Fatalf("Cache-Control = %q, want no-store", got)
			}
			if got := rec.Header().Get("X-CPAMP-Route-Owner"); got != "gateway" {
				t.Fatalf("X-CPAMP-Route-Owner = %q, want gateway", got)
			}
			if tc.method == http.MethodHead && rec.Body.Len() != 0 {
				t.Fatalf("HEAD body len = %d, want 0", rec.Body.Len())
			}
			landing := do(http.MethodGet, rec.Header().Get("Location"), map[string]string{"Accept": browserAccept})
			if landing.Code != http.StatusOK || landing.Header().Get("X-CPAMP-Route-Owner") != "manager" {
				t.Fatalf("303 target %q returned status=%d owner=%q, want 200 manager", rec.Header().Get("Location"), landing.Code, landing.Header().Get("X-CPAMP-Route-Owner"))
			}
		})
	}

	for _, tc := range []struct {
		name    string
		method  string
		target  string
		headers map[string]string
	}{
		{name: "no-accept", method: http.MethodGet, target: "/console"},
		{name: "curl-wildcard-accept", method: http.MethodGet, target: "/console", headers: map[string]string{"Accept": "*/*"}},
		{name: "json-accept", method: http.MethodGet, target: "/console", headers: map[string]string{"Accept": "application/json"}},
		{name: "json-preferred-over-html", method: http.MethodGet, target: "/console", headers: map[string]string{"Accept": "application/json, text/html;q=0.9"}},
		{name: "plain-tied-with-html", method: http.MethodGet, target: "/console", headers: map[string]string{"Accept": "text/plain, text/html"}},
		{name: "html-q-zero", method: http.MethodGet, target: "/console", headers: map[string]string{"Accept": "text/html;q=0"}},
		{name: "wildcard-preferred-over-html", method: http.MethodGet, target: "/console", headers: map[string]string{"Accept": "*/*, text/html;q=0.8"}},
		{name: "quoted-param-with-semicolon-and-html-q-zero", method: http.MethodGet, target: "/console", headers: map[string]string{"Accept": `text/html;profile="a;q=1;b";q=0, application/json;q=0.9`}},
		{name: "quoted-param-with-escaped-quote-and-html-q-zero", method: http.MethodGet, target: "/console", headers: map[string]string{"Accept": `text/html;profile="a,\"q=1\",b";q=0, application/json;q=0.9`}},
		{name: "unterminated-quoted-accept-param", method: http.MethodGet, target: "/console", headers: map[string]string{"Accept": `text/html;profile="unterminated`}},
		{name: "post-console-with-html-accept", method: http.MethodPost, target: "/console", headers: map[string]string{"Accept": browserAccept}},
		{name: "put-console-with-html-accept", method: http.MethodPut, target: "/console", headers: map[string]string{"Accept": browserAccept}},
		{name: "cors-fetch-mode", method: http.MethodGet, target: "/console", headers: map[string]string{"Accept": browserAccept, "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "empty"}},
		{name: "websocket-upgrade", method: http.MethodGet, target: "/console", headers: map[string]string{"Accept": browserAccept, "Connection": "Upgrade", "Upgrade": "websocket"}},
		{name: "model-v1-models-with-html-accept", method: http.MethodGet, target: "/v1/models", headers: map[string]string{"Accept": browserAccept}},
		{name: "model-v1beta-models-with-html-accept", method: http.MethodGet, target: "/v1beta/models", headers: map[string]string{"Accept": browserAccept}},
		{name: "model-root-models-with-html-accept", method: http.MethodGet, target: "/models", headers: map[string]string{"Accept": browserAccept}},
		{name: "encoded-model-v1-models", method: http.MethodGet, target: "/v1%2fmodels", headers: map[string]string{"Accept": browserAccept}},
	} {
		t.Run("unchanged-503/"+tc.name, func(t *testing.T) {
			rec := do(tc.method, tc.target, tc.headers)
			if rec.Code != http.StatusServiceUnavailable {
				t.Fatalf("status = %d, want %d", rec.Code, http.StatusServiceUnavailable)
			}
			if got := rec.Header().Get("Location"); got != "" {
				t.Fatalf("unexpected Location = %q", got)
			}
			if got := rec.Header().Get("X-CPAMP-Route-Owner"); got != "gateway" {
				t.Fatalf("X-CPAMP-Route-Owner = %q, want gateway", got)
			}
		})
	}

	if managerProxyHits != 0 || gatewayHits != 0 {
		t.Fatalf("unexpected non-Bootstrap upstream traffic before projection: manager=%d gateway=%d", managerProxyHits, gatewayHits)
	}

	// Uncommitted Fresh projection on another candidate path redirects /console
	// browser navigations only while Manager's durable authority confirms pre-commit.
	routes.state = FreshRouteState{InstallationID: "i", Generation: "g", OperationID: "op", Revision: 1, Target: "/private", Committed: false}
	if rec := do(http.MethodGet, "/console", map[string]string{"Accept": browserAccept}); rec.Code != http.StatusSeeOther || rec.Header().Get("Location") != bootstrapUI {
		t.Fatalf("uncommitted projection navigation = %d Location=%q", rec.Code, rec.Header().Get("Location"))
	}
	if rec := do(http.MethodGet, "/console", map[string]string{"Accept": "*/*"}); rec.Code != http.StatusServiceUnavailable || rec.Header().Get("Location") != "" {
		t.Fatalf("uncommitted projection non-HTML = %d Location=%q", rec.Code, rec.Header().Get("Location"))
	}
	// Durable commit succeeded in Manager (or Manager posture is unknown/503) while
	// the post-commit projection publish to Ingress failed: keep 503, never 303 to 404.
	uiAvailable = false
	authorityStatus = http.StatusServiceUnavailable
	authorityBody = ""
	if rec := do(http.MethodGet, "/console", map[string]string{"Accept": browserAccept}); rec.Code != http.StatusServiceUnavailable || rec.Header().Get("Location") != "" {
		t.Fatalf("durable-committed or unavailable posture with uncommitted projection = %d Location=%q, want 503 without redirect", rec.Code, rec.Header().Get("Location"))
	}
	uiAvailable = true
	authorityStatus = http.StatusNotFound
	authorityBody = `{"bootstrapUI":true}`
	// Once Fresh routing is committed, unadmitted non-Control browser navigations keep 503 unchanged.
	routes.state = FreshRouteState{InstallationID: "i", Generation: "g", OperationID: "op", Revision: 1, Target: "/private", Committed: true}
	if rec := do(http.MethodGet, "/console", map[string]string{"Accept": browserAccept}); rec.Code != http.StatusServiceUnavailable || rec.Header().Get("Location") != "" {
		t.Fatalf("committed projection navigation = %d Location=%q, want 503 without redirect", rec.Code, rec.Header().Get("Location"))
	}
	if managerProxyHits != 0 || gatewayHits != 0 {
		t.Fatalf("unexpected non-Bootstrap upstream traffic on unadmitted routes: manager=%d gateway=%d", managerProxyHits, gatewayHits)
	}
	// Explicit legacy Manager mode still forwards to Gateway unchanged.
	routes.state = FreshRouteState{}
	legacy = true
	if rec := do(http.MethodGet, "/console", map[string]string{"Accept": browserAccept}); rec.Code != http.StatusOK || gatewayHits != 1 {
		t.Fatalf("legacy passthrough = %d gatewayHits=%d", rec.Code, gatewayHits)
	}
}

func recContentTypeJSON(ct string) bool {
	return ct == "application/json" || len(ct) > len("application/json;") && ct[:len("application/json;")] == "application/json;"
}

func TestPreCommitRootAndManagementNavigationRedirectsAndBoundaries(t *testing.T) {
	var managerProxyHits, gatewayHits int
	bootstrapUI := FixedBootstrapUIPath
	uiAvailable := false
	authorityStatus := http.StatusNotFound
	authorityBody := ""
	const customControl = "/custom-control"
	const customInference = "/custom-inference"

	manager := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case FreshRoutingAuthorityPath:
			if authorityBody != "" {
				w.Header().Set("Content-Type", "application/json")
			}
			w.WriteHeader(authorityStatus)
			if authorityBody != "" {
				_, _ = io.WriteString(w, authorityBody)
			}
		case bootstrapUI:
			if !uiAvailable {
				http.NotFound(w, r)
				return
			}
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.WriteHeader(http.StatusOK)
			_, _ = io.WriteString(w, "<!doctype html><div id=\"root\"></div>")
		case customControl:
			managerProxyHits++
			w.WriteHeader(http.StatusOK)
			_, _ = io.WriteString(w, "canonical-control")
		default:
			managerProxyHits++
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer manager.Close()

	gateway := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		gatewayHits++
		w.WriteHeader(http.StatusOK)
	}))
	defer gateway.Close()

	m, _ := url.Parse(manager.URL)
	g, _ := url.Parse(gateway.URL)
	routes := &FreshRoutes{}
	var posture PreFreshPosture
	legacy := false
	h := NewFreshHandler(routes, m, g, log.New(io.Discard, "", 0), func(context.Context) bool { return legacy })

	do := func(method, target string, headers map[string]string) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, target, nil)
		for k, v := range headers {
			req.Header.Set(k, v)
		}
		if host, ok := headers["Host"]; ok {
			req.Host = host
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	browserAccept := "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"

	// 1. Default PreFreshPendingClosed (unavailable before EnablePreFreshPosture) keeps 503 for HTML navigations.
	for _, method := range []string{http.MethodGet, http.MethodHead} {
		for _, target := range []string{"/", "/management.html"} {
			rec := do(method, target, map[string]string{"Accept": "text/html,application/xhtml+xml", "Sec-Fetch-Mode": "navigate"})
			if rec.Code != http.StatusServiceUnavailable || rec.Header().Get("Location") != "" {
				t.Fatalf("unavailable default %s %s = %d Location=%q, want 503 without redirect", method, target, rec.Code, rec.Header().Get("Location"))
			}
		}
	}

	h.EnablePreFreshPosture(func(context.Context) PreFreshPosture {
		if legacy {
			return PreFreshLegacyGateway
		}
		return posture
	})

	// 2. PreFreshPendingClosed (unavailable posture): canonical browser HTML navigations return 503 without redirecting,
	// while non-HTML, cross-site fetch, POST, and encoded legacy-entry aliases fail closed directly with 404 + no-store.
	posture = PreFreshPendingClosed
	for _, method := range []string{http.MethodGet, http.MethodHead} {
		for _, target := range []string{"/", "/management.html"} {
			rec := do(method, target, map[string]string{"Accept": "text/html,application/xhtml+xml"})
			if rec.Code != http.StatusServiceUnavailable || rec.Header().Get("Location") != "" || rec.Header().Get("Cache-Control") != "no-store" {
				t.Fatalf("PreFreshPendingClosed %s %s = %d Location=%q Cache-Control=%q, want 503 no-store without redirect",
					method, target, rec.Code, rec.Header().Get("Location"), rec.Header().Get("Cache-Control"))
			}
		}
	}
	for _, tc := range []struct {
		name    string
		method  string
		target  string
		headers map[string]string
	}{
		{name: "get-root-json", method: http.MethodGet, target: "/", headers: map[string]string{"Accept": "application/json"}},
		{name: "get-management-wildcard", method: http.MethodGet, target: "/management.html", headers: map[string]string{"Accept": "*/*"}},
		{name: "get-root-cross-site-cors", method: http.MethodGet, target: "/", headers: map[string]string{"Accept": "application/json", "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "empty"}},
		{name: "get-management-cross-site-html-cors", method: http.MethodGet, target: "/management.html", headers: map[string]string{"Accept": "text/html", "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "empty"}},
		{name: "encoded-management-html", method: http.MethodGet, target: "/%6danagement.html", headers: map[string]string{"Accept": "text/html", "Sec-Fetch-Mode": "navigate"}},
	} {
		rec := do(tc.method, tc.target, tc.headers)
		if rec.Code != http.StatusNotFound || rec.Header().Get("Location") != "" || rec.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("PreFreshPendingClosed non-nav %s = %d Location=%q Cache-Control=%q, want 404 no-store", tc.name, rec.Code, rec.Header().Get("Location"), rec.Header().Get("Cache-Control"))
		}
	}
	if managerProxyHits != 0 || gatewayHits != 0 {
		t.Fatalf("PreFreshPendingClosed leaked to upstreams: manager=%d gateway=%d", managerProxyHits, gatewayHits)
	}

	// 3. PreFreshBootstrap redirects HTML browser GET/HEAD navigations on / and /management.html to Bootstrap UI.
	uiAvailable = true
	authorityBody = `{"bootstrapUI":true}`
	posture = PreFreshBootstrap
	redirectCases := []struct {
		name    string
		method  string
		target  string
		headers map[string]string
	}{
		{name: "get-root-navigate", method: http.MethodGet, target: "/", headers: map[string]string{"Accept": "text/html,application/xhtml+xml", "Sec-Fetch-Mode": "navigate"}},
		{name: "get-root-empty-fetch-mode", method: http.MethodGet, target: "/", headers: map[string]string{"Accept": browserAccept}},
		{name: "head-root-navigate", method: http.MethodHead, target: "/", headers: map[string]string{"Accept": "text/html,application/xhtml+xml", "Sec-Fetch-Mode": "navigate"}},
		{name: "get-root-xhtml-only", method: http.MethodGet, target: "/", headers: map[string]string{"Accept": "application/xhtml+xml", "Sec-Fetch-Mode": "navigate"}},
		{name: "get-root-query-untrusted-host", method: http.MethodGet, target: "/?from=bookmark", headers: map[string]string{"Accept": "text/html", "Host": "evil.example:9999", "X-Forwarded-Host": "evil.example", "Forwarded": "host=evil.example"}},
		{name: "get-management-navigate", method: http.MethodGet, target: "/management.html", headers: map[string]string{"Accept": "text/html,application/xhtml+xml", "Sec-Fetch-Mode": "navigate"}},
		{name: "get-management-empty-fetch-mode", method: http.MethodGet, target: "/management.html", headers: map[string]string{"Accept": browserAccept}},
		{name: "head-management-navigate", method: http.MethodHead, target: "/management.html", headers: map[string]string{"Accept": "text/html,application/xhtml+xml", "Sec-Fetch-Mode": "navigate"}},
		{name: "get-management-xhtml-only", method: http.MethodGet, target: "/management.html?v=1", headers: map[string]string{"Accept": "application/xhtml+xml"}},
		{name: "get-management-lower-app-wildcard", method: http.MethodGet, target: "/management.html", headers: map[string]string{"Accept": "text/html, application/*;q=0.9"}},
		{name: "get-management-explicit-low-json-over-app-wildcard", method: http.MethodGet, target: "/management.html", headers: map[string]string{"Accept": "text/html, application/*, application/json;q=0.5"}},
	}
	for _, tc := range redirectCases {
		t.Run("pre-commit-redirect/"+tc.name, func(t *testing.T) {
			rec := do(tc.method, tc.target, tc.headers)
			if rec.Code != http.StatusSeeOther {
				t.Fatalf("status = %d, want 303", rec.Code)
			}
			if got := rec.Header().Get("Location"); got != bootstrapUI {
				t.Fatalf("Location = %q, want %q", got, bootstrapUI)
			}
			if got := rec.Header().Get("Cache-Control"); got != "no-store" {
				t.Fatalf("Cache-Control = %q, want no-store", got)
			}
			if tc.method == http.MethodHead && rec.Body.Len() != 0 {
				t.Fatalf("HEAD body len = %d, want 0", rec.Body.Len())
			}
			landing := do(http.MethodGet, rec.Header().Get("Location"), map[string]string{"Accept": browserAccept})
			if landing.Code != http.StatusOK || landing.Header().Get("X-CPAMP-Route-Owner") != "manager" {
				t.Fatalf("landing %q status=%d owner=%q, want 200 manager", rec.Header().Get("Location"), landing.Code, landing.Header().Get("X-CPAMP-Route-Owner"))
			}
		})
	}
	if managerProxyHits != 0 || gatewayHits != 0 {
		t.Fatalf("browser redirects leaked to upstreams: manager=%d gateway=%d", managerProxyHits, gatewayHits)
	}

	// 4. Pre-commit non-HTML probes and non-navigate requests stay 404 (never 303).
	nonHTMLCases := []struct {
		name    string
		method  string
		target  string
		headers map[string]string
	}{
		{name: "get-root-no-accept", method: http.MethodGet, target: "/"},
		{name: "get-management-no-accept", method: http.MethodGet, target: "/management.html"},
		{name: "get-root-wildcard", method: http.MethodGet, target: "/", headers: map[string]string{"Accept": "*/*"}},
		{name: "get-management-wildcard", method: http.MethodGet, target: "/management.html", headers: map[string]string{"Accept": "*/*"}},
		{name: "get-root-json", method: http.MethodGet, target: "/", headers: map[string]string{"Accept": "application/json"}},
		{name: "get-management-json", method: http.MethodGet, target: "/management.html", headers: map[string]string{"Accept": "application/json"}},
		{name: "get-management-json-preferred", method: http.MethodGet, target: "/management.html", headers: map[string]string{"Accept": "application/json, text/html;q=0.9"}},
		{name: "get-management-equal-json-html", method: http.MethodGet, target: "/management.html", headers: map[string]string{"Accept": "text/html;q=0.9, application/json;q=0.9"}},
		{name: "get-management-equal-app-wildcard", method: http.MethodGet, target: "/management.html", headers: map[string]string{"Accept": "text/html, application/*"}},
		{name: "get-management-equal-text-wildcard", method: http.MethodGet, target: "/management.html", headers: map[string]string{"Accept": "text/html, text/*"}},
		{name: "get-root-equal-all-wildcard", method: http.MethodGet, target: "/", headers: map[string]string{"Accept": "text/html, */*"}},
		{name: "get-root-cors", method: http.MethodGet, target: "/", headers: map[string]string{"Accept": "text/html,application/xhtml+xml", "Sec-Fetch-Mode": "cors"}},
		{name: "get-root-cross-site-fetch-json", method: http.MethodGet, target: "/", headers: map[string]string{"Accept": "application/json", "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "empty"}},
		{name: "get-management-cross-site-fetch-wildcard", method: http.MethodGet, target: "/management.html", headers: map[string]string{"Accept": "*/*", "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "empty"}},
		{name: "get-management-cross-site-fetch-html-empty-dest", method: http.MethodGet, target: "/management.html", headers: map[string]string{"Accept": "text/html", "Sec-Fetch-Site": "cross-site", "Sec-Fetch-Dest": "empty"}},
		{name: "get-management-same-origin", method: http.MethodGet, target: "/management.html", headers: map[string]string{"Accept": "text/html,application/xhtml+xml", "Sec-Fetch-Mode": "same-origin"}},
		{name: "post-root-html", method: http.MethodPost, target: "/", headers: map[string]string{"Accept": "text/html,application/xhtml+xml"}},
		{name: "post-management-html", method: http.MethodPost, target: "/management.html", headers: map[string]string{"Accept": "text/html,application/xhtml+xml"}},
		{name: "encoded-management-html", method: http.MethodGet, target: "/%6danagement.html", headers: map[string]string{"Accept": "text/html", "Sec-Fetch-Mode": "navigate"}},
		{name: "double-encoded-management-html", method: http.MethodGet, target: "/%256danagement.html", headers: map[string]string{"Accept": "text/html,application/xhtml+xml", "Sec-Fetch-Mode": "navigate"}},
		{name: "dot-segment-management-html", method: http.MethodGet, target: "/./management.html", headers: map[string]string{"Accept": "text/html,application/xhtml+xml", "Sec-Fetch-Mode": "navigate"}},
		{name: "double-slash-management-html", method: http.MethodGet, target: "http://example.com//management.html", headers: map[string]string{"Accept": "text/html,application/xhtml+xml", "Sec-Fetch-Mode": "navigate"}},
		{name: "dot-segment-root", method: http.MethodGet, target: "/./", headers: map[string]string{"Accept": "text/html,application/xhtml+xml", "Sec-Fetch-Mode": "navigate"}},
	}
	for _, tc := range nonHTMLCases {
		t.Run("pre-commit-non-html/"+tc.name, func(t *testing.T) {
			rec := do(tc.method, tc.target, tc.headers)
			if rec.Code != http.StatusNotFound || rec.Header().Get("Location") != "" || rec.Header().Get("Cache-Control") != "no-store" {
				t.Fatalf("status=%d Location=%q Cache-Control=%q, want 404 no-store without redirect", rec.Code, rec.Header().Get("Location"), rec.Header().Get("Cache-Control"))
			}
		})
	}
	if managerProxyHits != 0 || gatewayHits != 0 {
		t.Fatalf("pre-commit non-HTML probes leaked to upstreams: manager=%d gateway=%d", managerProxyHits, gatewayHits)
	}
	// 5. Uncommitted active Fresh projection enforces identical canonical-only / and /management.html boundaries:
	// - canonical browser HTML -> 303 under PreFreshBootstrap, 503 under PreFreshPendingClosed
	// - canonical non-HTML/CORS/POST -> 404 (via Manager) under PreFreshBootstrap, 503 under PreFreshPendingClosed
	// - encoded /%6danagement.html -> 404 (never 303 or 503) under both postures
	routes.state = FreshRouteState{InstallationID: "i", Generation: "g", OperationID: "op", Revision: 1, Target: customControl, Committed: false}
	for _, method := range []string{http.MethodGet, http.MethodHead} {
		for _, target := range []string{"/", "/management.html"} {
			rec := do(method, target, map[string]string{"Accept": "text/html,application/xhtml+xml", "Sec-Fetch-Mode": "navigate"})
			if rec.Code != http.StatusSeeOther || rec.Header().Get("Location") != bootstrapUI || rec.Header().Get("Cache-Control") != "no-store" {
				t.Fatalf("uncommitted %s %s = %d Location=%q Cache-Control=%q, want 303 %q no-store",
					method, target, rec.Code, rec.Header().Get("Location"), rec.Header().Get("Cache-Control"), bootstrapUI)
			}
		}
	}
	for _, tc := range nonHTMLCases {
		t.Run("uncommitted-non-html/"+tc.name, func(t *testing.T) {
			rec := do(tc.method, tc.target, tc.headers)
			if rec.Code != http.StatusNotFound || rec.Header().Get("Location") != "" {
				t.Fatalf("uncommitted non-HTML %s %s = %d Location=%q, want 404 without redirect", tc.method, tc.target, rec.Code, rec.Header().Get("Location"))
			}
			if got := rec.Header().Get("Cache-Control"); got != "no-store" {
				t.Fatalf("uncommitted non-HTML %s %s Cache-Control=%q, want no-store", tc.method, tc.target, got)
			}
		})
	}
	posture = PreFreshPendingClosed
	for _, target := range []string{"/", "/management.html"} {
		rec := do(http.MethodGet, target, map[string]string{"Accept": "text/html,application/xhtml+xml", "Sec-Fetch-Mode": "navigate"})
		if rec.Code != http.StatusServiceUnavailable || rec.Header().Get("Location") != "" || rec.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("uncommitted unavailable %s = %d Location=%q Cache-Control=%q, want 503 no-store", target, rec.Code, rec.Header().Get("Location"), rec.Header().Get("Cache-Control"))
		}
	}
	for _, tc := range nonHTMLCases {
		t.Run("uncommitted-unavailable-non-html/"+tc.name, func(t *testing.T) {
			rec := do(tc.method, tc.target, tc.headers)
			if rec.Code != http.StatusNotFound || rec.Header().Get("Location") != "" || rec.Header().Get("Cache-Control") != "no-store" {
				t.Fatalf("uncommitted unavailable non-HTML %s %s = %d Location=%q Cache-Control=%q, want 404 no-store", tc.method, tc.target, rec.Code, rec.Header().Get("Location"), rec.Header().Get("Cache-Control"))
			}
		})
	}
	if managerProxyHits != 0 || gatewayHits != 0 {
		t.Fatalf("uncommitted non-HTML probes leaked to upstreams: manager=%d gateway=%d", managerProxyHits, gatewayHits)
	}
	// 6. Post-commit (External and Managed) closes /, /management.html, and encoded aliases with 404 + Cache-Control: no-store
	// even for browser HTML navigations and leaks zero controlBasePath.
	posture = PreFreshBootstrap // Even if stale, committed projection must stay closed.
	for _, committedCase := range []struct {
		name  string
		state FreshRouteState
	}{
		{
			name:  "external-committed",
			state: FreshRouteState{InstallationID: "i", Generation: "g", OperationID: "op", Revision: 2, Target: customControl, Committed: true},
		},
		{
			name:  "managed-committed",
			state: FreshRouteState{InstallationID: "i", Generation: "g", OperationID: "op", Revision: 3, Target: customControl, InferenceTarget: customInference, Committed: true, InferenceCommitted: true},
		},
	} {
		t.Run("post-commit/"+committedCase.name, func(t *testing.T) {
			routes.state = committedCase.state
			for _, method := range []string{http.MethodGet, http.MethodHead} {
				for _, target := range []string{"/", "/management.html", "/%6danagement.html", "/%256danagement.html", "/./management.html"} {
					for _, hdr := range []map[string]string{
						{"Accept": browserAccept},
						{"Accept": "application/json"},
						{"Accept": "*/*"},
					} {
						rec := do(method, target, hdr)
						if rec.Code != http.StatusNotFound || rec.Header().Get("Location") != "" {
							t.Fatalf("%s %s hdr=%v status=%d Location=%q, want 404 without redirect", method, target, hdr, rec.Code, rec.Header().Get("Location"))
						}
						if got := rec.Header().Get("Cache-Control"); got != "no-store" {
							t.Fatalf("%s %s hdr=%v Cache-Control=%q, want no-store", method, target, hdr, got)
						}
						if strings.Contains(rec.Body.String(), customControl) {
							t.Fatalf("%s %s leaked controlBasePath in body: %q", method, target, rec.Body.String())
						}
					}
				}
			}
			if ctrl := do(http.MethodGet, customControl, map[string]string{"Accept": browserAccept}); ctrl.Code != http.StatusOK {
				t.Fatalf("custom control path %s = %d, want 200", customControl, ctrl.Code)
			}
		})
	}

	// 7. Legacy 1.x posture forwards / and /management.html to Manager instead of redirecting.
	routes.state = FreshRouteState{}
	legacy = true
	beforeManagerHits := managerProxyHits
	for _, target := range []string{"/", "/management.html"} {
		rec := do(http.MethodGet, target, map[string]string{"Accept": "text/html,application/xhtml+xml", "Sec-Fetch-Mode": "navigate"})
		if rec.Code != http.StatusNotFound || rec.Header().Get("Location") != "" {
			t.Fatalf("legacy %s = %d Location=%q, want proxied manager response without bootstrap redirect", target, rec.Code, rec.Header().Get("Location"))
		}
	}
	if managerProxyHits != beforeManagerHits+2 {
		t.Fatalf("legacy / and /management.html did not proxy to manager: hits %d -> %d", beforeManagerHits, managerProxyHits)
	}

	// 8. Raw RequestURI tampering (even if an intermediary cleaned r.URL.Path) fails closed with 404 + no-store.
	legacy = false
	posture = PreFreshBootstrap
	routes.state = FreshRouteState{InstallationID: "i", Generation: "g", OperationID: "op", Revision: 1, Target: customControl, Committed: false}
	for _, rawURI := range []string{"/./management.html", "/./management.html?v=1", "//management.html", "/%256danagement.html"} {
		req := httptest.NewRequest(http.MethodGet, "/management.html", nil)
		req.RequestURI = rawURI
		req.Header.Set("Accept", "text/html,application/xhtml+xml")
		req.Header.Set("Sec-Fetch-Mode", "navigate")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusNotFound || rec.Header().Get("Location") != "" || rec.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("raw RequestURI %q = %d Location=%q Cache-Control=%q, want 404 no-store", rawURI, rec.Code, rec.Header().Get("Location"), rec.Header().Get("Cache-Control"))
		}
	}

	// 9. Private chat mode (h.chat != nil) with InferenceTarget == "" still closes legacy-entry aliases with 404 (never 503)
	// once committed and enforces canonical pre-commit redirects/404s before privateChat.ServeHTTP.
	chatManagerURL, _ := url.Parse("http://127.0.0.1:18319")
	chatGatewayURL, _ := url.Parse("http://127.0.0.1:8317")
	chatRoutes := &FreshRoutes{}
	chatHandler := NewFreshHandler(chatRoutes, chatManagerURL, chatGatewayURL, log.New(io.Discard, "", 0), nil)
	chatHandler.EnablePrivateChat(chatManagerURL, chatGatewayURL)
	if chatHandler.chat == nil {
		t.Fatal("expected EnablePrivateChat to attach privateChat handler")
	}
	chatHandler.EnablePreFreshPosture(func(context.Context) PreFreshPosture { return PreFreshBootstrap })

	chatRoutes.state = FreshRouteState{InstallationID: "i", Generation: "g", OperationID: "op", Revision: 1, Target: customControl, Committed: false}
	for _, target := range []string{"/", "/management.html"} {
		req := httptest.NewRequest(http.MethodGet, target, nil)
		req.Header.Set("Accept", "text/html,application/xhtml+xml")
		req.Header.Set("Sec-Fetch-Mode", "navigate")
		rec := httptest.NewRecorder()
		chatHandler.ServeHTTP(rec, req)
		if rec.Code != http.StatusSeeOther || rec.Header().Get("Location") != bootstrapUI || rec.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("privateChat active-uncommitted %s = %d Location=%q Cache-Control=%q, want 303 %q no-store",
				target, rec.Code, rec.Header().Get("Location"), rec.Header().Get("Cache-Control"), bootstrapUI)
		}
	}
	for _, target := range []string{"/%256danagement.html", "/./management.html"} {
		req := httptest.NewRequest(http.MethodGet, target, nil)
		req.Header.Set("Accept", "text/html,application/xhtml+xml")
		req.Header.Set("Sec-Fetch-Mode", "navigate")
		rec := httptest.NewRecorder()
		chatHandler.ServeHTTP(rec, req)
		if rec.Code != http.StatusNotFound || rec.Header().Get("Location") != "" || rec.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("privateChat active-uncommitted %s = %d Location=%q Cache-Control=%q, want 404 no-store",
				target, rec.Code, rec.Header().Get("Location"), rec.Header().Get("Cache-Control"))
		}
	}

	chatRoutes.state = FreshRouteState{InstallationID: "i", Generation: "g", OperationID: "op", Revision: 2, Target: customControl, Committed: true}
	for _, method := range []string{http.MethodGet, http.MethodHead} {
		for _, target := range []string{"/", "/management.html", "/%256danagement.html", "/./management.html"} {
			req := httptest.NewRequest(method, target, nil)
			req.Header.Set("Accept", "text/html,application/xhtml+xml")
			req.Header.Set("Sec-Fetch-Mode", "navigate")
			rec := httptest.NewRecorder()
			chatHandler.ServeHTTP(rec, req)
			if rec.Code != http.StatusNotFound || rec.Header().Get("Location") != "" || rec.Header().Get("Cache-Control") != "no-store" {
				t.Fatalf("privateChat committed without inference %s %s = %d Location=%q Cache-Control=%q, want 404 no-store",
					method, target, rec.Code, rec.Header().Get("Location"), rec.Header().Get("Cache-Control"))
			}
		}
	}
}
