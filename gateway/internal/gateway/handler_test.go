package gateway

import (
	"bufio"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

func handlerFor(t *testing.T, upstream http.Handler, timeout time.Duration) http.Handler {
	t.Helper()
	server := httptest.NewServer(upstream)
	t.Cleanup(server.Close)
	u, _ := url.Parse(server.URL)
	return NewHandler(Config{RankURL: u, PilotURL: u, Timeout: timeout}, slog.New(slog.NewTextHandler(io.Discard, nil)))
}

func TestProxyPreservesContracts(t *testing.T) {
	for _, tc := range []struct {
		method, path, upstreamPath, body string
		status                           int
	}{
		{"GET", "/api/rank/v1/products/search?q=hello%20world&currency=USD&max_price=50", "/v1/products/search?q=hello%20world&currency=USD&max_price=50", "", 501},
		{"GET", "/api/rank/v1/products/item%2Fone", "/v1/products/item%2Fone", "", 404},
		{"POST", "/api/rank/v1/events", "/v1/events", `{"kind":"click"}`, 200},
		{"GET", "/api/pilot/v1/preferences", "/v1/preferences", "", 200},
		{"PATCH", "/api/pilot/v1/preferences", "/v1/preferences", `{"text":"lightweight"}`, 200},
		{"DELETE", "/api/pilot/v1/preferences/p1", "/v1/preferences/p1", "", 200},
		{"DELETE", "/api/pilot/v1/sessions/s1", "/v1/sessions/s1", "", 200},
		{"POST", "/api/pilot/v1/chat", "/v1/chat", `{"message":"hi","session_id":"abc"}`, 422},
		{"GET", "/api/rank/v1/recommendations?user_id=test", "/v1/recommendations?user_id=test", "", 200},
	} {
		t.Run(tc.path, func(t *testing.T) {
			handler := handlerFor(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				wantURL, _ := url.Parse(tc.upstreamPath)
				if r.URL.EscapedPath() != wantURL.EscapedPath() || r.URL.Query().Encode() != wantURL.Query().Encode() {
					t.Errorf("URI = %q, want %q", r.RequestURI, tc.upstreamPath)
				}
				if r.Method != tc.method {
					t.Errorf("method = %s", r.Method)
				}
				body, _ := io.ReadAll(r.Body)
				if string(body) != tc.body {
					t.Errorf("body = %s", body)
				}
				if r.Header.Get("X-Gateway-Request-ID") == "" {
					t.Error("missing gateway ID")
				}
				w.Header().Set("X-Request-ID", "python-id")
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(tc.status)
				_, _ = io.WriteString(w, `{"request_id":"python-id","items":[]}`)
			}), time.Second)
			r := httptest.NewRequest(tc.method, tc.path, strings.NewReader(tc.body))
			w := httptest.NewRecorder()
			handler.ServeHTTP(w, r)
			if w.Code != tc.status {
				t.Fatalf("status = %d, body = %s", w.Code, w.Body.String())
			}
			if w.Header().Get("X-Request-ID") != "python-id" || w.Header().Get("X-Gateway-Request-ID") == "" {
				t.Errorf("bad tracing headers: %v", w.Header())
			}
			if w.Body.String() != `{"request_id":"python-id","items":[]}` {
				t.Error("response body modified")
			}
		})
	}
}

func TestGatewayErrors(t *testing.T) {
	handler := handlerFor(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		<-r.Context().Done()
	}), 20*time.Millisecond)
	for _, tc := range []struct {
		method, path, code string
		status             int
	}{
		{"GET", "/api/rank/v1/products/search?q=x", "upstream_timeout", 504},
		{"DELETE", "/api/pilot/v1/chat", "method_not_allowed", 405},
		{"GET", "/api/rank/docs", "not_found", 404},
	} {
		r := httptest.NewRequest(tc.method, tc.path, nil)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		if w.Code != tc.status {
			t.Fatalf("%s status = %d", tc.path, w.Code)
		}
		var body struct {
			RequestID string `json:"request_id"`
			Error     struct {
				Code string `json:"code"`
			} `json:"error"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		if body.Error.Code != tc.code || body.RequestID != w.Header().Get("X-Request-ID") || body.RequestID == "" {
			t.Errorf("invalid error: %s", w.Body.String())
		}
	}
}

func TestLivenessAndReadiness(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/healthz" {
			t.Errorf("probe path = %s", r.URL.Path)
		}
		w.WriteHeader(200)
	}))
	defer server.Close()
	u, _ := url.Parse(server.URL)
	handler := NewHandler(Config{RankURL: u, PilotURL: u, Timeout: time.Second}, slog.New(slog.NewTextHandler(io.Discard, nil)))
	check := func(path string, status int) {
		t.Helper()
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != status {
			t.Errorf("%s status = %d, body = %s", path, w.Code, w.Body.String())
		}
	}
	check("/readyz", 200)
	server.Close()
	check("/healthz", 200)
	check("/readyz", 503)
	check("/api/rank/healthz", 502)
}

func TestConfigRejectsInvalidUpstreams(t *testing.T) {
	for _, value := range []string{"ftp://example.com", "http://user:secret@example.com", "http://example.com/path", "http://example.com?key=secret", "://"} {
		if _, err := upstreamURL(value); err == nil {
			t.Errorf("accepted %q", value)
		}
	}
	t.Setenv("GATEWAY_UPSTREAM_TIMEOUT", "0s")
	if _, err := LoadConfig(); err == nil {
		t.Error("accepted zero timeout")
	}
	t.Setenv("GATEWAY_UPSTREAM_TIMEOUT", "25s")
	t.Setenv("GATEWAY_ADDR", "127.0.0.1:8090")
	t.Setenv("GATEWAY_RANK_URL", "http://127.0.0.1:8001")
	t.Setenv("GATEWAY_PILOT_URL", "http://127.0.0.1:8002")
	if _, err := LoadConfig(); err != nil {
		t.Fatal(err)
	}
}

func TestChatStreamFlushesBeforeCompletion(t *testing.T) {
	release := make(chan struct{})
	handler := handlerFor(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/stream" || r.Header.Get("X-Aisle-Visitor") != "visitor-id" {
			t.Errorf("unexpected stream request %s", r.URL.Path)
		}
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, "event: status\ndata: {}\n\n")
		w.(http.Flusher).Flush()
		select {
		case <-release:
			_, _ = io.WriteString(w, "event: done\ndata: {}\n\n")
		case <-r.Context().Done():
		}
	}), 4*time.Second)
	server := httptest.NewServer(handler)
	defer server.Close()
	req, err := http.NewRequest(http.MethodPost, server.URL+"/api/pilot/v1/chat/stream", strings.NewReader("{}"))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("X-Aisle-Visitor", "visitor-id")
	client := server.Client()
	client.Timeout = 2 * time.Second
	response, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	reader := bufio.NewReader(response.Body)
	line, err := reader.ReadString('\n')
	close(release)
	if err != nil || line != "event: status\n" {
		t.Fatalf("first frame %q, %v", line, err)
	}
	rest, err := io.ReadAll(reader)
	if err != nil || !strings.Contains(string(rest), "event: done") {
		t.Fatalf("missing done event %q, %v", rest, err)
	}
}

func TestPilotSessionHeaders(t *testing.T) {
	handler := handlerFor(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Aisle-Visitor") != "visitor" || r.Header.Get("Idempotency-Key") != "attempt" {
			t.Errorf("missing visitor or retry identifier")
		}
		w.WriteHeader(http.StatusOK)
	}), time.Second)
	req := httptest.NewRequest("POST", "/api/pilot/v1/chat/stream", nil)
	req.Header.Set("X-Aisle-Visitor", "visitor")
	req.Header.Set("Idempotency-Key", "attempt")
	res := httptest.NewRecorder()
	handler.ServeHTTP(res, req)
	if res.Code != http.StatusOK {
		t.Fatal(res.Code)
	}
}
