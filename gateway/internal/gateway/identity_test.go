package gateway

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"
)

func TestGuestSignatureAndReplay(t *testing.T) {
	key := strings.Repeat("x", 32)
	l := &limits{}
	prepare := func(cookie *http.Cookie) (*http.Request, *http.Cookie) {
		r := httptest.NewRequest("GET", "/api/rank/v1/products/search?q=guitar&user_id=spoof", nil)
		r.Header.Set("X-Aisle-User", "spoof")
		r.Header.Set("X-Rank-Shadow", "1")
		if cookie != nil {
			r.AddCookie(cookie)
		}
		w := httptest.NewRecorder()
		if !l.prepare(w, r, key) {
			t.Fatal(w.Code)
		}
		user := r.Header.Get("X-Aisle-User")
		if len(user) != 32 || r.URL.Query().Get("user_id") != user || r.Header.Get("X-Rank-Shadow") != "" || r.Header.Get("Cookie") != "" || len(r.Header.Get("X-Aisle-Signature")) != 64 {
			t.Fatal("request identity")
		}
		cookies := w.Result().Cookies()
		if len(cookies) > 0 {
			return r, cookies[0]
		}
		return r, nil
	}
	a, c := prepare(nil)
	if c == nil || !c.HttpOnly || c.SameSite != http.SameSiteLaxMode {
		t.Fatal("cookie")
	}
	b, next := prepare(c)
	if next != nil || a.URL.RawQuery != b.URL.RawQuery {
		t.Fatal("session changed")
	}
	c.Value += "a"
	if _, fresh := prepare(c); fresh == nil {
		t.Fatal("accepted changed cookie")
	}
	w := httptest.NewRecorder()
	if l.prepare(w, httptest.NewRequest("POST", "/api/rank/v1/events", strings.NewReader(strings.Repeat("x", 16385))), key) || w.Code != 413 {
		t.Fatal("body limit")
	}
}

func TestSignedAllocationRollback(t *testing.T) {
	path := t.TempDir() + "/policy"
	c := Config{RankSecret: "test-key", RolloutFile: path}
	write := func(data string) {
		if err := os.WriteFile(path, []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
	}
	sig := mac(c.RankSecret, "rollout:5:a.b")
	policy := `{"percent":5,"snapshot":"a.b","signature":"` + sig + `"}`
	write(policy)
	if n, id := allocation(c); n != 5 || id != "a.b" {
		t.Fatal(n, id)
	}
	for _, data := range []string{strings.Replace(policy, ":5,", ":6,", 1), "{", `{"percent":0}`} {
		write(data)
		if n, _ := allocation(c); n != 0 {
			t.Fatal(n)
		}
	}
}

func TestPolicyControlsCandidateAndRejectsSnapshotDrift(t *testing.T) {
	base := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, "base")
	}))
	defer base.Close()
	candidate := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Rank-Snapshot", "v5.candidate")
		io.WriteString(w, "candidate")
	}))
	defer candidate.Close()
	u, _ := url.Parse(base.URL)
	v, _ := url.Parse(candidate.URL)
	c := Config{RankURL: u, PilotURL: u, CandidateURL: v, RolloutFile: t.TempDir() + "/policy", RankSecret: strings.Repeat("a", 32), Timeout: time.Second}
	handler := NewHandler(c, slog.New(slog.NewTextHandler(io.Discard, nil)))
	check := func(snapshot, want string) {
		t.Helper()
		sig := mac(c.RankSecret, "rollout:100:"+snapshot)
		data := `{"percent":100,"snapshot":"` + snapshot + `","signature":"` + sig + `"}`
		if snapshot == "" {
			data = `{"percent":0}`
		}
		if err := os.WriteFile(c.RolloutFile, []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest("GET", "/api/rank/v1/products/search?q=guitar", nil))
		if w.Body.String() != want {
			t.Fatal(w.Code, w.Body.String())
		}
	}
	check("v5.candidate", "candidate")
	check("v5.different", "base")
	check("", "base")
}

func TestPilotVisitorAndStream(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if len(r.Header.Get("X-Aisle-User")) != 32 || r.Header.Get("X-Aisle-Visitor") != "" || r.Header.Get("X-Aisle-Service") != "" || r.Header.Get("X-Aisle-Signature") == "" || r.Header.Get("Traceparent") == "" {
			t.Error("missing pilot context")
		}
		w.Header().Set("Content-Type", "text/event-stream")
		io.WriteString(w, "event: status\ndata: {}\n\n")
		w.(http.Flusher).Flush()
		io.WriteString(w, "event: done\ndata: {}\n\n")
	}))
	defer upstream.Close()
	u, _ := url.Parse(upstream.URL)
	handler := NewHandler(Config{RankSecret: strings.Repeat("s", 32), PilotURL: u, RankURL: u, Timeout: time.Second}, slog.Default())
	for _, size := range []int{2, 17000} {
		req := httptest.NewRequest("POST", "/api/pilot/v1/chat/stream", strings.NewReader(strings.Repeat("x", size)))
		req.Header.Set("X-Aisle-Visitor", "client")
		req.Header.Set("X-Aisle-Service", "pilot")
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, req)
		if size > 16384 && w.Code != 413 || size == 2 && (!w.Flushed || !strings.Contains(w.Body.String(), "event: done")) {
			t.Fatal(w.Code, w.Body.String())
		}
	}
}
