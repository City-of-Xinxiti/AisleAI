package gateway

import (
	"fmt"
	"net"
	"net/url"
	"os"
	"strconv"
	"time"
)

type Config struct {
	Experiments  []experiment
	RolloutFile  string
	RankSecret   string
	CandidateURL *url.URL
	Canary       int
	Shadow       int
	MaxSearch    int
	Addr         string
	RankURL      *url.URL
	PilotURL     *url.URL
	Timeout      time.Duration
	PilotTimeout time.Duration
}

func LoadConfig() (Config, error) {
	get := func(name, fallback string) string {
		if value := os.Getenv(name); value != "" {
			return value
		}
		return fallback
	}
	config := Config{Addr: get("GATEWAY_ADDR", "127.0.0.1:8090")}
	config.RankSecret = get("GATEWAY_RANK_SECRET", "")
	config.RolloutFile = os.Getenv("GATEWAY_ROLLOUT_FILE")
	if config.RolloutFile != "" && config.RankSecret == "" {
		return Config{}, fmt.Errorf("rollout file requires GATEWAY_RANK_SECRET")
	}
	if config.RankSecret != "" && len(config.RankSecret) < 32 {
		return Config{}, fmt.Errorf("GATEWAY_RANK_SECRET requires 32 bytes")
	}
	if _, _, err := net.SplitHostPort(config.Addr); err != nil {
		return Config{}, fmt.Errorf("GATEWAY_ADDR must be host:port")
	}
	var err error
	config.Experiments, err = experiments(os.Getenv("GATEWAY_EXPERIMENTS"))
	if err != nil {
		return Config{}, err
	}
	if len(config.Experiments) > 0 && config.RankSecret == "" {
		return Config{}, fmt.Errorf("experiments require a shared secret")
	}
	config.RankURL, err = upstreamURL(get("GATEWAY_RANK_URL", "http://127.0.0.1:8001"))
	if err != nil {
		return Config{}, fmt.Errorf("GATEWAY_RANK_URL: %w", err)
	}
	config.PilotURL, err = upstreamURL(get("GATEWAY_PILOT_URL", "http://127.0.0.1:8002"))
	if err != nil {
		return Config{}, fmt.Errorf("GATEWAY_PILOT_URL: %w", err)
	}
	config.Timeout, err = time.ParseDuration(get("GATEWAY_UPSTREAM_TIMEOUT", "25s"))
	if err != nil || config.Timeout <= 0 || config.Timeout > 5*time.Minute {
		return Config{}, fmt.Errorf("GATEWAY_UPSTREAM_TIMEOUT must be a positive duration at most 5m")
	}
	config.PilotTimeout, err = time.ParseDuration(get("GATEWAY_PILOT_TIMEOUT", "125s"))
	if err != nil || config.PilotTimeout <= 0 || config.PilotTimeout > 5*time.Minute {
		return Config{}, fmt.Errorf("GATEWAY_PILOT_TIMEOUT must be a positive duration at most 5m")
	}
	if raw := os.Getenv("GATEWAY_RANK_CANDIDATE"); raw != "" {
		config.CandidateURL, err = upstreamURL(raw)
		if err != nil {
			return Config{}, fmt.Errorf("GATEWAY_RANK_CANDIDATE: %w", err)
		}
	}
	for name, target := range map[string]*int{"GATEWAY_SEARCH_CANARY": &config.Canary, "GATEWAY_SEARCH_SHADOW": &config.Shadow, "GATEWAY_SEARCH_CONCURRENCY": &config.MaxSearch} {
		*target, err = strconv.Atoi(get(name, "0"))
		if err != nil || *target < 0 || *target > 10000 {
			return Config{}, fmt.Errorf("invalid %s", name)
		}
	}
	if config.Canary+config.Shadow > 100 || (config.Canary+config.Shadow > 0 && config.CandidateURL == nil) {
		return Config{}, fmt.Errorf("invalid search allocation")
	}
	return config, nil
}

func upstreamURL(value string) (*url.URL, error) {
	u, err := url.Parse(value)
	if err != nil || u.Hostname() == "" || (u.Scheme != "http" && u.Scheme != "https") ||
		u.User != nil || u.RawQuery != "" || u.Fragment != "" || (u.Path != "" && u.Path != "/") {
		return nil, fmt.Errorf("expected an http(s) origin without credentials, path, query or fragment")
	}
	return u, nil
}
