package gateway

import (
	"fmt"
	"net/http"
	"strings"
	"sync/atomic"
	"time"
)

type counters struct {
	requests, errors, nanos atomic.Uint64
}
type metrics struct{ rank, pilot counters }

func (m *metrics) observe(path string, code int, elapsed time.Duration) {
	var c *counters
	switch {
	case strings.HasPrefix(path, "/api/rank/"):
		c = &m.rank
	case strings.HasPrefix(path, "/api/pilot/"):
		c = &m.pilot
	default:
		return
	}
	c.requests.Add(1)
	if code >= 500 {
		c.errors.Add(1)
	}
	c.nanos.Add(uint64(elapsed))
}
func (m *metrics) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/plain; version=0.0.4")
	for name, c := range map[string]*counters{"pilot": &m.pilot, "rank": &m.rank} {
		fmt.Fprintf(w, "gateway_requests_total{service=%q} %d\ngateway_errors_total{service=%q} %d\ngateway_duration_seconds_total{service=%q} %g\n", name, c.requests.Load(), name, c.errors.Load(), name, float64(c.nanos.Load())/1e9)
	}
}
