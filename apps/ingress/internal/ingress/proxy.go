package ingress

import (
	"context"
	"io"
	"log"
	"mime"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"
	"sync"
	"time"
)

const proxyBufferSize = 32 << 10

// PreFreshPosture describes Manager's durable routing posture before Ingress
// holds a committed Fresh routing projection.
type PreFreshPosture uint8

const (
	// PreFreshPendingClosed is the fail-closed zero value: all non-Control
	// traffic stays 503 without redirecting browser navigations unless Manager
	// positively confirms pre-commit Bootstrap UI availability.
	PreFreshPendingClosed PreFreshPosture = iota
	// PreFreshBootstrap indicates Manager positively confirmed routing is not
	// committed and the fixed Bootstrap UI is actively serving.
	PreFreshBootstrap
	// PreFreshLegacyGateway preserves the explicit 204 legacy Manager
	// passthrough to the model Gateway.
	PreFreshLegacyGateway
)

type Handler struct {
	classifier       Classifier
	manager          http.Handler
	gateway          http.Handler
	fresh            *FreshRoutes
	legacyGateway    func(context.Context) bool
	preFreshPosture  func(context.Context) PreFreshPosture
	gatewayAdmission func(context.Context) bool
	chat             *privateChat
}

func NewFreshHandler(fresh *FreshRoutes, managerURL, gatewayURL *url.URL, logger *log.Logger, legacyGateway func(context.Context) bool) *Handler {
	legacy := NewTransitionalClassifier()
	matcher := ControlMatcherFunc(func(p string) bool {
		if fresh != nil && fresh.Active() {
			return p == "/health" || fresh.Matches(p)
		}
		return legacy.Classify(p) == RouteManager
	})
	h := NewHandler(NewClassifier(matcher), managerURL, gatewayURL, logger)
	h.fresh = fresh
	h.legacyGateway = legacyGateway
	return h
}

func NewHandler(classifier Classifier, managerURL, gatewayURL *url.URL, logger *log.Logger) *Handler {
	return &Handler{
		classifier: classifier,
		manager:    newReverseProxy(managerURL, logger),
		gateway:    newReverseProxy(gatewayURL, logger),
	}
}

// EnableFreshGatewayAdmission admits Fresh client Gateway traffic only while
// the private Manager answer for the live routing projection is positive. It is
// the only way a Fresh installation opens the model Gateway; without it every
// Fresh Gateway request stays 503.
func (h *Handler) EnableFreshGatewayAdmission(admitted func(context.Context) bool) {
	h.gatewayAdmission = admitted
}

// EnablePreFreshPosture supplies Manager's current private authority posture
// used whenever Ingress has not yet observed a committed Fresh projection.
func (h *Handler) EnablePreFreshPosture(posture func(context.Context) PreFreshPosture) {
	h.preFreshPosture = posture
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	route := h.classifier.ClassifyRequest(r)
	switch route {
	case RouteManager:
		w.Header().Set("X-CPAMP-Route-Owner", "manager")
		if h.handleLegacyEntry(w, r) {
			return
		}
		h.manager.ServeHTTP(w, r)
	case RouteDeny:
		// Retired/ambiguous Control ownership is denied at the transport edge;
		// do not forward Manager/Admin-looking credentials to either upstream.
		http.NotFound(w, r)
	default:
		w.Header().Set("X-CPAMP-Route-Owner", "gateway")
		if h.handleLegacyEntry(w, r) {
			return
		}
		if h.chat != nil && (h.fresh == nil || !h.fresh.Active() || h.fresh.State().InferenceTarget == "") {
			h.chat.ServeHTTP(w, r)
			return
		}
		if h.fresh != nil && h.fresh.Active() {
			state := h.fresh.State()
			if h.fresh.MatchesInferenceCandidate(r) {
				stripped, ok := StripInferenceRequest(r, state.InferenceTarget)
				if !ok {
					http.NotFound(w, r)
					return
				}
				if h.chat != nil {
					h.chat.ServeHTTP(w, stripped)
					return
				}
				if !state.Committed || !state.InferenceCommitted || h.gatewayAdmission == nil || !h.gatewayAdmission(r.Context()) {
					http.Error(w, "gateway pending configuration", http.StatusServiceUnavailable)
					return
				}
				h.gateway.ServeHTTP(w, stripped)
				return
			}
			// Unprefixed requests never fall back to the model Gateway when Fresh or
			// upgraded-v2 routing projection is active.
			if !state.Committed {
				if isPreCommitBrowserNavigation(r) && h.resolvePreFreshPosture(r.Context()) == PreFreshBootstrap {
					redirectToBootstrapUI(w, r)
					return
				}
				http.Error(w, "gateway pending configuration", http.StatusServiceUnavailable)
				return
			}
			if state.InferenceCommitted || state.InferenceTarget != "" {
				http.NotFound(w, r)
				return
			}
			// Committed control route without an inference prefix (External mode or
			// pre-upgrade v2 awaiting one-time inference prefix completion): keep
			// Gateway strictly closed without forwarding.
			http.Error(w, "gateway pending configuration", http.StatusServiceUnavailable)
			return
		}
		// Only a positive legacy-mode reply from the private Manager authority
		// preserves the separate pre-Fresh passthrough contract. A handler
		// without Fresh routing keeps its plain classifier-to-Gateway behavior.
		if h.fresh != nil {
			switch h.resolvePreFreshPosture(r.Context()) {
			case PreFreshLegacyGateway:
				h.gateway.ServeHTTP(w, r)
				return
			case PreFreshBootstrap:
				if isPreCommitBrowserNavigation(r) {
					redirectToBootstrapUI(w, r)
					return
				}
			}
			http.Error(w, "gateway pending configuration", http.StatusServiceUnavailable)
			return
		}
		h.gateway.ServeHTTP(w, r)
	}
}

func (h *Handler) resolvePreFreshPosture(ctx context.Context) PreFreshPosture {
	if h.preFreshPosture != nil {
		return h.preFreshPosture(ctx)
	}
	if h.legacyGateway != nil && h.legacyGateway(ctx) {
		return PreFreshLegacyGateway
	}
	return PreFreshPendingClosed
}

func redirectToBootstrapUI(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Location", FixedBootstrapUIPath)
	if r.Method == http.MethodHead {
		w.WriteHeader(http.StatusSeeOther)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(http.StatusSeeOther)
	_, _ = io.WriteString(w, `<a href="`+FixedBootstrapUIPath+`">See Other</a>.`+"\n")
}

func isPreCommitBrowserNavigation(r *http.Request) bool {
	if r == nil || r.URL == nil {
		return false
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		return false
	}
	if r.Header.Get("Upgrade") != "" {
		return false
	}
	if mode := strings.TrimSpace(r.Header.Get("Sec-Fetch-Mode")); mode != "" && !strings.EqualFold(mode, "navigate") {
		return false
	}
	if dest := strings.TrimSpace(r.Header.Get("Sec-Fetch-Dest")); dest != "" && !strings.EqualFold(dest, "document") {
		return false
	}
	if !acceptPrefersHTML(r.Header) {
		return false
	}
	return !gatewayDataPlaneCandidate(r)
}

func (h *Handler) handleLegacyEntry(w http.ResponseWriter, r *http.Request) bool {
	if h.fresh == nil || !isLegacyEntryCandidate(r) {
		return false
	}
	if h.fresh.Active() {
		state := h.fresh.State()
		w.Header().Set("Cache-Control", "no-store")
		if !state.Committed && isPreCommitEntryPath(r) && isPreCommitBrowserNavigation(r) {
			if h.resolvePreFreshPosture(r.Context()) == PreFreshBootstrap {
				redirectToBootstrapUI(w, r)
				return true
			}
			http.Error(w, "gateway pending configuration", http.StatusServiceUnavailable)
			return true
		}
		http.NotFound(w, r)
		return true
	}
	posture := h.resolvePreFreshPosture(r.Context())
	if posture == PreFreshLegacyGateway {
		return false
	}
	w.Header().Set("Cache-Control", "no-store")
	if isPreCommitEntryPath(r) && isPreCommitBrowserNavigation(r) {
		if posture == PreFreshBootstrap {
			redirectToBootstrapUI(w, r)
			return true
		}
		http.Error(w, "gateway pending configuration", http.StatusServiceUnavailable)
		return true
	}
	http.NotFound(w, r)
	return true
}

func isPreCommitEntryPath(r *http.Request) bool {
	if r == nil || r.URL == nil {
		return false
	}
	pathValue := r.URL.Path
	if pathValue == "" {
		pathValue = "/"
	}
	if pathValue != "/" && pathValue != "/management.html" {
		return false
	}
	escaped := r.URL.EscapedPath()
	if escaped == "" {
		escaped = "/"
	}
	if escaped != pathValue {
		return false
	}
	if r.RequestURI != "" {
		rawTarget := strings.SplitN(r.RequestURI, "?", 2)[0]
		if rawTarget != pathValue {
			return false
		}
	}
	return true
}

func isLegacyEntryCandidate(r *http.Request) bool {
	if r == nil || r.URL == nil {
		return false
	}
	pathValue := r.URL.Path
	if pathValue == "" {
		pathValue = "/"
	}
	for _, raw := range [4]string{pathValue, r.URL.RawPath, r.URL.EscapedPath(), r.RequestURI} {
		if raw == "" {
			continue
		}
		if index := strings.IndexByte(raw, '?'); index >= 0 {
			raw = raw[:index]
		}
		if raw == "" {
			continue
		}
		for _, candidate := range routeCandidates(raw) {
			if candidate == "/" || candidate == "/management.html" {
				return true
			}
		}
	}
	return false
}

func gatewayDataPlaneCandidate(r *http.Request) bool {
	pathValue := r.URL.Path
	if pathValue == "" {
		pathValue = "/"
	}
	for _, raw := range [4]string{pathValue, r.URL.RawPath, r.URL.EscapedPath(), r.RequestURI} {
		if raw == "" {
			continue
		}
		if index := strings.IndexByte(raw, '?'); index >= 0 {
			raw = raw[:index]
		}
		for _, candidate := range routeCandidates(raw) {
			for _, prefix := range [8]string{"/models", "/v0", "/v1", "/v1beta", "/v8", "/openai/v1", "/backend-api/codex", "/api/provider"} {
				if candidate == prefix || strings.HasPrefix(candidate, prefix+"/") {
					return true
				}
			}
		}
	}
	return false
}

func acceptPrefersHTML(header http.Header) bool {
	htmlQ := -1
	htmlPos := -1
	maxOtherQ := -1
	wildcardAllQ := -1
	wildcardAppQ := -1
	wildcardTextQ := -1
	jsonSeen, jsonQ := false, -1
	plainSeen, plainQ := false, -1
	sseSeen, sseQ := false, -1
	maxSpecificOtherQ := -1
	maxSpecificOtherPos := -1
	pos := 0

	for _, raw := range header.Values("Accept") {
		ok := forEachAcceptRange(raw, func(item string) {
			mediaType, params, err := mime.ParseMediaType(item)
			if err != nil {
				pos++
				return
			}
			q, valid := acceptWeight(params)
			if !valid {
				pos++
				return
			}
			switch mediaType {
			case "text/html", "application/xhtml+xml":
				if q > htmlQ {
					htmlQ = q
					htmlPos = pos
				}
			default:
				if q > maxOtherQ {
					maxOtherQ = q
				}
				switch mediaType {
				case "*/*":
					if q > wildcardAllQ {
						wildcardAllQ = q
					}
				case "application/*":
					if q > wildcardAppQ {
						wildcardAppQ = q
					}
				case "text/*":
					if q > wildcardTextQ {
						wildcardTextQ = q
					}
				case "application/json":
					jsonSeen = true
					if q > jsonQ {
						jsonQ = q
					}
				case "text/plain":
					plainSeen = true
					if q > plainQ {
						plainQ = q
					}
				case "text/event-stream":
					sseSeen = true
					if q > sseQ {
						sseQ = q
					}
				}
				if mediaType != "*/*" && !strings.HasSuffix(mediaType, "/*") {
					if q > maxSpecificOtherQ {
						maxSpecificOtherQ = q
						maxSpecificOtherPos = pos
					}
				}
			}
			pos++
		})
		if !ok {
			return false
		}
	}
	if htmlQ <= 0 || maxOtherQ > htmlQ {
		return false
	}
	if effectiveCompetingWeight(jsonSeen, jsonQ, wildcardAppQ, wildcardAllQ) >= htmlQ ||
		effectiveCompetingWeight(plainSeen, plainQ, wildcardTextQ, wildcardAllQ) >= htmlQ ||
		effectiveCompetingWeight(sseSeen, sseQ, wildcardTextQ, wildcardAllQ) >= htmlQ {
		return false
	}
	if maxSpecificOtherQ == htmlQ && maxSpecificOtherPos < htmlPos {
		return false
	}
	return true
}

func effectiveCompetingWeight(seen bool, explicitQ, typeWildcardQ, allWildcardQ int) int {
	if seen {
		return explicitQ
	}
	if typeWildcardQ >= 0 {
		return typeWildcardQ
	}
	return allWildcardQ
}

func forEachAcceptRange(raw string, fn func(string)) bool {
	start := 0
	inQuotes := false
	escaped := false
	for i := range len(raw) {
		c := raw[i]
		if escaped {
			escaped = false
			continue
		}
		if inQuotes {
			if c == '\\' {
				escaped = true
			} else if c == '"' {
				inQuotes = false
			}
			continue
		}
		switch c {
		case '"':
			inQuotes = true
		case ',':
			if item := strings.TrimSpace(raw[start:i]); item != "" {
				fn(item)
			}
			start = i + 1
		}
	}
	if inQuotes {
		return false
	}
	if item := strings.TrimSpace(raw[start:]); item != "" {
		fn(item)
	}
	return true
}

func acceptWeight(params map[string]string) (int, bool) {
	raw, ok := params["q"]
	if !ok {
		return 1000, true
	}
	if len(raw) == 0 || len(raw) > 5 {
		return 0, false
	}
	if raw == "1" || raw == "1." || raw == "1.0" || raw == "1.00" || raw == "1.000" {
		return 1000, true
	}
	if raw[0] != '0' {
		return 0, false
	}
	if len(raw) == 1 || raw == "0." {
		return 0, true
	}
	if raw[1] != '.' {
		return 0, false
	}
	q, scale := 0, 100
	for i := 2; i < len(raw); i++ {
		if raw[i] < '0' || raw[i] > '9' {
			return 0, false
		}
		q += int(raw[i]-'0') * scale
		scale /= 10
	}
	return q, true
}

func newReverseProxy(target *url.URL, logger *log.Logger) *httputil.ReverseProxy {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Proxy = nil
	transport.DialContext = (&net.Dialer{
		Timeout:   10 * time.Second,
		KeepAlive: 30 * time.Second,
	}).DialContext
	transport.ForceAttemptHTTP2 = true
	transport.MaxIdleConns = 100
	transport.IdleConnTimeout = 90 * time.Second
	transport.ExpectContinueTimeout = time.Second

	return &httputil.ReverseProxy{
		Rewrite: func(request *httputil.ProxyRequest) {
			clearForwardingHeaders(request.Out.Header)
			request.SetURL(target)
			request.Out.Host = request.In.Host
			request.SetXForwarded()
		},
		Transport:     transport,
		FlushInterval: -1,
		BufferPool:    &bufferPool{},
		ErrorLog:      logger,
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, err error) {
			logger.Printf("upstream request failed: %v", err)
			http.Error(w, "upstream unavailable", http.StatusBadGateway)
		},
	}
}

func clearForwardingHeaders(header http.Header) {
	for name := range header {
		if strings.HasPrefix(strings.ToLower(name), "x-forwarded-") {
			header.Del(name)
		}
	}
	header.Del("Forwarded")
	header.Del("X-Real-IP")
}

type bufferPool struct {
	pool sync.Pool
}

func (p *bufferPool) Get() []byte {
	if value := p.pool.Get(); value != nil {
		return value.([]byte)
	}
	return make([]byte, proxyBufferSize)
}

func (p *bufferPool) Put(buffer []byte) {
	if cap(buffer) < proxyBufferSize {
		return
	}
	p.pool.Put(buffer[:proxyBufferSize])
}
