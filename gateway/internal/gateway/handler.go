package gateway

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strings"
	"sync"
	"time"
)

type requestIDKey struct{}

func NewHandler(config Config, logger *slog.Logger) http.Handler {
	mux := http.NewServeMux()
	limiter := &limits{}
	stats := &metrics{}
	mux.Handle("GET /metrics", stats)
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Proxy = nil // Service traffic uses explicitly configured upstreams.
	transport.DialContext = (&net.Dialer{Timeout: 3 * time.Second, KeepAlive: 30 * time.Second}).DialContext
	transport.ResponseHeaderTimeout = config.Timeout
	transport.MaxIdleConnsPerHost = 100
	transport.MaxIdleConns = 300

	register := func(path, method string, handler http.Handler) {
		mux.Handle(path, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method != method && !(method == http.MethodGet && r.Method == http.MethodHead) {
				w.Header().Set("Allow", method)
				writeError(w, r, http.StatusMethodNotAllowed, "method_not_allowed", "Method not allowed")
				return
			}
			handler.ServeHTTP(w, r)
		}))
	}
	register("/healthz", http.MethodGet, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "service": "AisleGateway", "request_id": requestID(r)})
	}))
	register("/readyz", http.MethodGet, readiness(config, transport))
	register("/api/healthz", http.MethodGet, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "service": "AisleGateway", "request_id": requestID(r)})
	}))
	register("/api/readyz", http.MethodGet, readiness(config, transport))
	rank := proxy(config.RankURL, "/api/rank", config.Timeout, transport)
	accountRoutes(mux, rank)
	pilot := proxy(config.PilotURL, "/api/pilot", config.Timeout, transport)
	chat := pilot
	if config.PilotTimeout > 0 {
		chatTransport := transport.Clone()
		chatTransport.ResponseHeaderTimeout = config.PilotTimeout
		chat = proxy(config.PilotURL, "/api/pilot", config.PilotTimeout, chatTransport)
	}
	register("/api/rank/healthz", http.MethodGet, rank)
	register("/api/rank/v1/products/search", http.MethodGet, searchTraffic(config, rank, transport, logger))
	register("/api/rank/v1/products/suggestions", http.MethodGet, rank)
	register("/api/rank/v1/products/{product_id}", http.MethodGet, rank)
	register("/api/rank/v1/recommendations", http.MethodGet, rank)
	register("/api/rank/v1/client-errors", http.MethodPost, rank)
	register("/api/rank/v1/events", http.MethodPost, rank)
	register("/api/pilot/healthz", http.MethodGet, pilot)
	register("/api/pilot/v1/chat", http.MethodPost, chat)
	register("/api/pilot/v1/chat/stream", http.MethodPost, chat)
	mux.HandleFunc("/api/pilot/v1/preferences", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodPatch {
			w.Header().Set("Allow", "GET, PATCH")
			writeError(w, r, http.StatusMethodNotAllowed, "method_not_allowed", "Method not allowed")
			return
		}
		pilot.ServeHTTP(w, r)
	})
	register("/api/pilot/v1/preferences/{id}", http.MethodDelete, pilot)
	register("/api/pilot/v1/sessions/{id}", http.MethodDelete, chat)
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		writeError(w, r, http.StatusNotFound, "not_found", "Route not found")
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		idBytes := make([]byte, 16)
		if _, err := rand.Read(idBytes); err != nil {
			logger.Error("request ID generation failed")
			http.Error(w, "Service unavailable", http.StatusServiceUnavailable)
			return
		}
		id := hex.EncodeToString(idBytes)
		r.Header.Set("Traceparent", "00-"+id+"-"+id[:16]+"-01")
		r = r.WithContext(context.WithValue(r.Context(), requestIDKey{}, id))
		w.Header().Set("X-Gateway-Request-ID", id)
		w.Header().Set("X-Request-ID", id)
		w.Header().Set("X-Content-Type-Options", "nosniff")
		recorder := &statusWriter{ResponseWriter: w, status: http.StatusOK}
		started := time.Now()
		r, ok := accountContext(recorder, r, config, transport)
		if !ok {
			return
		}
		if !(strings.HasPrefix(r.URL.Path, "/api/rank/") || strings.HasPrefix(r.URL.Path, "/api/pilot/v1/")) || limiter.prepare(recorder, r, config.RankSecret) {
			mux.ServeHTTP(recorder, r)
		}
		// No query strings, message bodies or credentials are logged.
		stats.observe(r.URL.Path, recorder.status, time.Since(started))
		logger.Info("request", "gateway_request_id", id, "upstream_request_id", w.Header().Get("X-Request-ID"),
			"method", r.Method, "path", r.URL.Path, "status", recorder.status, "duration_ms", time.Since(started).Milliseconds())
	})
}

func proxy(target *url.URL, prefix string, timeout time.Duration, transport http.RoundTripper) http.Handler {
	p := &httputil.ReverseProxy{
		Transport: transport,
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.SetURL(target)
			pr.Out.URL.Path = strings.TrimPrefix(pr.In.URL.Path, prefix)
			pr.Out.URL.RawPath = strings.TrimPrefix(pr.In.URL.RawPath, prefix)
			pr.SetXForwarded()
			pr.Out.Header.Del("X-Rank-Shadow")
			pr.Out.Header.Del("X-Aisle-Service")
			pr.Out.Header.Set("X-Gateway-Request-ID", requestID(pr.In))
			pr.Out.Header.Set("X-Request-ID", requestID(pr.In))
		},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			var netErr net.Error
			if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &netErr) && netErr.Timeout()) {
				writeError(w, r, http.StatusGatewayTimeout, "upstream_timeout", "Upstream service timed out")
				return
			}
			writeError(w, r, http.StatusBadGateway, "upstream_unavailable", "Upstream service unavailable")
		},
		ModifyResponse: func(response *http.Response) error {
			// Python currently creates its own ID. Keep that ID aligned with its JSON body.
			response.Header.Del("X-Gateway-Request-ID")
			if response.Header.Get("X-Request-ID") == "" {
				response.Header.Set("X-Request-ID", requestID(response.Request))
			}
			return nil
		},
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), timeout)
		defer cancel()
		// ReverseProxy appends upstream headers; avoid duplicating its request ID.
		w.Header().Del("X-Request-ID")
		p.ServeHTTP(w, r.WithContext(ctx))
	})
}

func readiness(config Config, transport http.RoundTripper) http.Handler {
	client := &http.Client{Transport: transport, Timeout: 2 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		states := make(map[string]string)
		var mu sync.Mutex
		var wg sync.WaitGroup
		for name, target := range map[string]*url.URL{"rank": config.RankURL, "pilot": config.PilotURL} {
			wg.Add(1)
			go func(name string, target *url.URL) {
				defer wg.Done()
				u := *target
				u.Path = "/healthz"
				if name == "rank" && config.RankSecret != "" {
					u.Path = "/readyz"
				}
				req, _ := http.NewRequestWithContext(r.Context(), http.MethodGet, u.String(), nil)
				req.Header.Set("X-Gateway-Request-ID", requestID(r))
				response, err := client.Do(req)
				state := "unavailable"
				if err == nil {
					response.Body.Close()
					if response.StatusCode == http.StatusOK {
						state = "ok"
					}
				}
				mu.Lock()
				states[name] = state
				mu.Unlock()
			}(name, target)
		}
		wg.Wait()
		status, code := "ok", http.StatusOK
		if states["rank"] != "ok" || states["pilot"] != "ok" {
			status, code = "unavailable", http.StatusServiceUnavailable
		}
		writeJSON(w, code, map[string]any{"status": status, "service": "AisleGateway", "upstreams": states, "request_id": requestID(r)})
	})
}

func requestID(r *http.Request) string {
	id, _ := r.Context().Value(requestIDKey{}).(string)
	return id
}

func writeError(w http.ResponseWriter, r *http.Request, status int, code, message string) {
	w.Header().Set("X-Request-ID", requestID(r))
	writeJSON(w, status, map[string]any{"error": map[string]string{"code": code, "message": message}, "request_id": requestID(r)})
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

type statusWriter struct {
	http.ResponseWriter
	status      int
	wroteHeader bool
}

func (w *statusWriter) WriteHeader(status int) {
	if status >= 100 && status < 200 && status != http.StatusSwitchingProtocols {
		w.ResponseWriter.WriteHeader(status)
		return
	}
	if !w.wroteHeader {
		w.status = status
		w.wroteHeader = true
	}
	w.ResponseWriter.WriteHeader(status)
}

func (w *statusWriter) Write(body []byte) (int, error) {
	if !w.wroteHeader {
		w.WriteHeader(http.StatusOK)
	}
	return w.ResponseWriter.Write(body)
}

func (w *statusWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }
