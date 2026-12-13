package gateway

import (
	"fmt"
	"net"
	"net/url"
	"os"
	"time"
)

type Config struct {
	Addr     string
	RankURL  *url.URL
	PilotURL *url.URL
	Timeout  time.Duration
}

func LoadConfig() (Config, error) {
	get := func(name, fallback string) string {
		if value := os.Getenv(name); value != "" {
			return value
		}
		return fallback
	}
	config := Config{Addr: get("GATEWAY_ADDR", "127.0.0.1:8090")}
	if _, _, err := net.SplitHostPort(config.Addr); err != nil {
		return Config{}, fmt.Errorf("GATEWAY_ADDR must be host:port")
	}
	var err error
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
