package gateway

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"
)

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
	if stopped && err == nil && resp.StatusCode < 500 {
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
		if strings.Contains(r.URL.Query().Get("page_strategy"), "-indexed-lexical-") {
			base.ServeHTTP(w, r)
			return
		}
		user := r.URL.Query().Get("user_id")
		if candidate != nil && user != "" {
			sum := sha256.Sum256([]byte("search-v1:" + user))
			bucket := int(binary.BigEndian.Uint32(sum[:4]) % 100)
			if bucket < c.Canary {
				candidate.ServeHTTP(w, r)
				return
			}
			if bucket < c.Canary+c.Shadow {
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
