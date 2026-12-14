package gateway

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
	"time"
)

func TestSearchTraffic(t *testing.T) {
	calls := make(chan string, 3)
	alt := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls <- r.Header.Get("X-Rank-Shadow") + r.URL.RequestURI()
		w.WriteHeader(201)
	}))
	defer alt.Close()
	u, _ := url.Parse(alt.URL)
	base := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(200) })
	cfg := Config{CandidateURL: u, Timeout: time.Second, Shadow: 100, MaxSearch: 1}
	check := func(path string, status int, expected string) {
		h := searchTraffic(cfg, base, http.DefaultTransport, slog.New(slog.NewTextHandler(io.Discard, nil)))
		w := httptest.NewRecorder()
		req := httptest.NewRequest("GET", "/api/rank/v1/products/search"+path, nil)
		req.Header.Set("X-Rank-Shadow", "1")
		h.ServeHTTP(w, req)
		if w.Code != status {
			t.Fatalf("status %d", w.Code)
		}
		if expected != "" {
			select {
			case got := <-calls:
				if got != expected {
					t.Fatal(got)
				}
			case <-time.After(time.Second):
				t.Fatal("candidate timeout")
			}
		}
	}
	check("?user_id=u", 200, "1/v1/products/search?user_id=u")
	cfg.Shadow = 0
	cfg.Canary = 100
	check("?user_id=u", 201, "/v1/products/search?user_id=u")
	check("?q=guitar", 200, "")
	check("?user_id=u&page_strategy=snapshot.v1-indexed-lexical-model", 200, "")
	cfg.Canary = 0
	check("?user_id=u", 200, "")
}

func TestCandidateFallback(t *testing.T) {
	stable := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.RequestURI() != "/v1/products/search?user_id=u" {
			t.Error(r.RequestURI)
		}
		w.WriteHeader(200)
	}))
	defer stable.Close()
	broken := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(503) }))
	defer broken.Close()
	u, _ := url.Parse(stable.URL)
	v, _ := url.Parse(broken.URL)
	handler := NewHandler(Config{RankURL: u, PilotURL: u, CandidateURL: v, Canary: 100, Timeout: time.Second}, slog.Default())
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, httptest.NewRequest("GET", "/api/rank/v1/products/search?user_id=u", nil))
	if w.Code != 200 {
		t.Fatalf("fallback status %d", w.Code)
	}
}
