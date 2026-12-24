package gateway

import (
	"net/http/httptest"
	"strings"
	"testing"
)

func TestSharedAssignments(t *testing.T) {
	specs, err := experiments(`[{"id":"s","layer":"search","variants":{"candidate":50,"base":50},"whitelist":{"guest":"candidate"},"end":100}]`)
	if err != nil {
		t.Fatal(err)
	}
	for user, want := range map[string]string{"a": "candidate", "b": "candidate", "visitor-1": "base", "guest": "candidate"} {
		id, group, active := choose(specs, "search", user, 4)
		if id != "s" || group != want || !active {
			t.Fatal(user, id, group)
		}
	}
	if _, _, ok := choose(specs, "search", "a", 100); ok {
		t.Fatal("expired")
	}
	if _, err = experiments(`[{"id":"s","layer":"search","variants":{"candidate":51,"base":50}}]`); err == nil {
		t.Fatal("over allocation")
	}
}

func TestSignedExperimentFallback(t *testing.T) {
	specs, err := experiments(`[{"id":"s","layer":"search","variants":{"candidate":100}}]`)
	if err != nil {
		t.Fatal(err)
	}
	c := Config{Experiments: specs, RankSecret: strings.Repeat("k", 32)}
	req := httptest.NewRequest("GET", "/api/rank/v1/products/search?q=guitar", nil)
	signRank(req, c.RankSecret, "user", nil)
	for _, served := range []string{"candidate", "fallback"} {
		route(req, c, served)
		raw := req.Header.Get("X-Aisle-Allocation")
		expected := mac(c.RankSecret, "allocation:"+req.Header.Get("X-Aisle-Signature")+":"+raw)
		if raw != `["s","candidate","`+served+`"]` || req.Header.Get("X-Aisle-Allocation-Sig") != expected {
			t.Fatal(raw)
		}
	}
}
