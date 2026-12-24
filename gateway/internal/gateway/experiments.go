package gateway

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"errors"
	"net/http"
	"sort"
	"strconv"
)

type experiment struct {
	ID        string
	Layer     string
	Variants  map[string]int
	Whitelist map[string]string
	Start     int64
	End       *int64
	Enabled   *bool
}

func (e experiment) active(t int64) bool {
	return (e.Enabled == nil || *e.Enabled) && t >= e.Start && (e.End == nil || t < *e.End)
}

func experiments(raw string) ([]experiment, error) {
	if raw == "" {
		return nil, nil
	}
	var specs []experiment
	if err := json.Unmarshal([]byte(raw), &specs); err != nil {
		return nil, err
	}
	ids := map[string]bool{}
	for _, e := range specs {
		if e.ID == "" || ids[e.ID] || e.Layer == "" || len(e.Variants) == 0 || e.End != nil && *e.End <= e.Start {
			return nil, errors.New("invalid experiment")
		}
		ids[e.ID] = true
		for name, w := range e.Variants {
			if w < 0 || w > 100 || e.Layer == "recommendation" && name != "hybrid" && name != "itemcf" && name != "multi_interest" || e.Layer == "search" && name != "base" && name != "candidate" {
				return nil, errors.New("invalid variant")
			}
		}
		for _, name := range e.Whitelist {
			if _, ok := e.Variants[name]; !ok {
				return nil, errors.New("invalid whitelist")
			}
		}
		if !e.active(e.Start) {
			continue
		}
		total := 0
		forced := map[string]bool{}
		for _, p := range specs {
			if p.Layer != e.Layer || !p.active(e.Start) {
				continue
			}
			for _, v := range p.Variants {
				total += v
			}
			for user := range p.Whitelist {
				if forced[user] {
					return nil, errors.New("whitelist conflict")
				}
				forced[user] = true
			}
		}
		if total > 100 {
			return nil, errors.New("invalid experiment allocation")
		}
	}
	return specs, nil
}

func choose(specs []experiment, layer, user string, now int64) (string, string, bool) {
	sum := sha256.Sum256([]byte(layer + ":" + user))
	bucket := int(binary.BigEndian.Uint32(sum[:4]) % 100)
	active := false
	for _, e := range specs {
		if e.Layer != layer || !e.active(now) {
			continue
		}
		active = true
		if v, ok := e.Whitelist[user]; ok {
			return e.ID, v, true
		}
	}
	for _, e := range specs {
		if e.Layer != layer || !e.active(now) {
			continue
		}
		names := make([]string, 0, len(e.Variants))
		for k := range e.Variants {
			names = append(names, k)
		}
		sort.Strings(names)
		for _, k := range names {
			if bucket < e.Variants[k] {
				return e.ID, k, true
			}
			bucket -= e.Variants[k]
		}
	}
	return "", "", active
}

// Bind the actual route and assigned group to this gateway request.
func experimentTime(r *http.Request) int64 {
	t, _ := strconv.ParseInt(r.Header.Get("X-Aisle-Time"), 10, 64)
	return t
}

func route(r *http.Request, c Config, served string) {
	if c.RankSecret == "" {
		return
	}
	user := r.Header.Get("X-Aisle-User")
	id, group, active := choose(c.Experiments, "search", user, experimentTime(r))
	if !active && r.Header.Get("X-Aisle-Allocation") == "" {
		return
	}
	pair := []string{id, group, served}
	if served == "fallback" {
		var prev []string
		if json.Unmarshal([]byte(r.Header.Get("X-Aisle-Allocation")), &prev) == nil && len(prev) == 3 {
			pair[0], pair[1] = prev[0], prev[1]
		}
	}
	raw, _ := json.Marshal(pair)
	r.Header.Set("X-Aisle-Allocation", string(raw))
	r.Header.Set("X-Aisle-Allocation-Sig", mac(c.RankSecret, "allocation:"+r.Header.Get("X-Aisle-Signature")+":"+string(raw)))
}
