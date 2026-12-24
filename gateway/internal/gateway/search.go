package gateway

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"
)

type snapshotKey struct{}

func allocation(c Config) (int, string) {
	if c.RolloutFile == "" {
		return c.Canary, ""
	}
	data, err := os.ReadFile(c.RolloutFile)
	var policy struct {
		Percent   int
		Snapshot  string
		Signature string
	}
	if err != nil || json.Unmarshal(data, &policy) != nil || policy.Percent < 1 || policy.Percent > 100 || policy.Snapshot == "" {
		return 0, ""
	}
	expected := mac(c.RankSecret, "rollout:"+strconv.Itoa(policy.Percent)+":"+policy.Snapshot)
	if !hmac.Equal([]byte(policy.Signature), []byte(expected)) {
		return 0, ""
	}
	return policy.Percent, policy.Snapshot
}

type candidateTransport struct {
	http.RoundTripper
	cfg    Config
	logger *slog.Logger
}

func (t candidateTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	ctx, cancel := context.WithCancel(req.Context())
	timer := time.AfterFunc(t.cfg.Timeout*2/3, cancel)
	resp, err := t.RoundTripper.RoundTrip(req.Clone(ctx))
	stopped := timer.Stop()
	expected, _ := req.Context().Value(snapshotKey{}).(string)
	if stopped && err == nil && resp.StatusCode < 500 && (expected == "" || resp.Header.Get("X-Rank-Snapshot") == expected) {
		resp.Body = &candidateBody{resp.Body, cancel}
		return resp, nil
	}
	cancel()
	if resp != nil {
		resp.Body.Close()
	}
	if req.Context().Err() != nil {
		return nil, req.Context().Err()
	}
	t.logger.Warn("search_fallback", "request_id", req.Header.Get("X-Gateway-Request-ID"))
	fallback := req.Clone(req.Context())
	fallback.URL.Scheme = t.cfg.RankURL.Scheme
	fallback.URL.Host = t.cfg.RankURL.Host
	fallback.Host = t.cfg.RankURL.Host
	route(fallback, t.cfg, "fallback")
	return t.RoundTripper.RoundTrip(fallback)
}

type candidateBody struct {
	io.ReadCloser
	cancel context.CancelFunc
}

func (b *candidateBody) Close() error {
	defer b.cancel()
	return b.ReadCloser.Close()
}

func searchTraffic(c Config, base http.Handler, transport http.RoundTripper, log *slog.Logger) http.Handler {
	var candidate http.Handler
	if c.CandidateURL != nil {
		candidate = proxy(c.CandidateURL, "/api/rank", c.Timeout, candidateTransport{transport, c, log})
	}
	slots := make(chan struct{}, c.MaxSearch)
	shadow := make(chan struct{}, 4)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if c.MaxSearch > 0 {
			select {
			case slots <- struct{}{}:
				defer func() { <-slots }()
			default:
				w.Header().Set("Retry-After", "1")
				writeError(w, r, 429, "busy", "Try again shortly")
				return
			}
		}
		route(r, c, "base")
		if strings.Contains(r.URL.Query().Get("page_strategy"), "-indexed-lexical-") {
			base.ServeHTTP(w, r)
			return
		}
		user := r.URL.Query().Get("user_id")
		if candidate != nil && user != "" {
			sum := sha256.Sum256([]byte("search-v1:" + user))
			bucket := int(binary.BigEndian.Uint32(sum[:4]) % 100)
			canary, snapshot := allocation(c)
			_, group, active := choose(c.Experiments, "search", user, experimentTime(r))
			chosen := bucket < canary
			if active {
				chosen = group == "candidate" && (c.RolloutFile == "" || chosen)
			}
			if chosen {
				route(r, c, "candidate")
				r = r.WithContext(context.WithValue(r.Context(), snapshotKey{}, snapshot))
				candidate.ServeHTTP(w, r)
				return
			}
			if c.Shadow > 0 && ((active && bucket < c.Shadow) || (!active && bucket < canary+c.Shadow)) {
				select {
				case shadow <- struct{}{}:
					url := strings.TrimSuffix(c.CandidateURL.String(), "/")
					query, id := r.URL.RawQuery, requestID(r)
					go func() {
						defer func() { <-shadow }()
						start := time.Now()
						ctx, cancel := context.WithTimeout(context.Background(), c.Timeout)
						defer cancel()
						req, err := http.NewRequestWithContext(ctx, "GET", url+"/v1/products/search?"+query, nil)
						if err != nil {
							return
						}
						req.Header.Set("X-Gateway-Request-ID", id)
						req.Header.Set("X-Rank-Shadow", "1")
						if c.RankSecret != "" {
							signRank(req, c.RankSecret, user, nil)
						}
						status := 0
						if resp, err := transport.RoundTrip(req); err == nil {
							status = resp.StatusCode
							io.Copy(io.Discard, resp.Body)
							resp.Body.Close()
						}
						log.Info("search_shadow", "request_id", id, "status", status, "duration_ms", time.Since(start).Milliseconds())
					}()
				default:
					log.Info("shadow_skipped", "request_id", requestID(r))
				}
			}
		}
		base.ServeHTTP(w, r)
	})
}
