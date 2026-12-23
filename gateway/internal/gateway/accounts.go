package gateway

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"time"
)

type accountKey struct{}

func accountRoutes(mux *http.ServeMux, rank http.Handler) {
	for _, name := range []string{"auth", "users", "admin", "analytics", "ads"} {
		mux.Handle("/api/rank/v1/"+name+"/", rank)
	}
}

func accountContext(w http.ResponseWriter, r *http.Request, c Config, transport http.RoundTripper) (*http.Request, bool) {
	r.Header.Del("X-Account")
	for _, name := range []string{"auth", "users", "admin", "analytics", "ads"} {
		prefix := "/api/" + name + "/v1/"
		if strings.HasPrefix(r.URL.Path, prefix) {
			r.URL.Path = "/api/rank/v1/" + name + "/" + strings.TrimPrefix(r.URL.Path, prefix)
			r.URL.RawPath = ""
		}
	}
	if c.RankSecret == "" || !(strings.HasPrefix(r.URL.Path, "/api/rank/") || strings.HasPrefix(r.URL.Path, "/api/pilot/")) {
		return r, true
	}
	write := r.Method != "GET" && r.Method != "HEAD"
	if write && (r.Header.Get("Sec-Fetch-Site") == "cross-site" || (strings.HasPrefix(r.URL.Path, "/api/rank/v1/auth/") && r.Header.Get("X-Aisle-App") != "web")) {
		writeError(w, r, 403, "csrf", "请刷新页面。")
		return r, false
	}
	cookie, err := r.Cookie("aisle_account")
	if err != nil {
		return r, true
	}
	w.Header().Set("Cache-Control", "private, no-store")
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "GET", c.RankURL.String()+"/v1/internal/account", nil)
	if err != nil {
		writeError(w, r, 503, "identity", "请稍后重试。")
		return r, false
	}
	req.Header.Set("X-Gateway-Request-ID", requestID(r))
	req.Header.Set("X-Account", cookie.Value)
	signRank(req, c.RankSecret, "gateway", nil)
	res, err := transport.RoundTrip(req)
	if err != nil {
		writeError(w, r, 503, "identity", "请稍后重试。")
		return r, false
	}
	defer res.Body.Close()
	if res.StatusCode == 401 {
		for _, k := range []string{"aisle_account", "aisle_csrf"} {
			http.SetCookie(w, &http.Cookie{Name: k, Path: "/", MaxAge: -1})
		}
		writeError(w, r, 401, "session", "请重新登录。")
		return r, false
	}
	var user struct {
		User string
		CSRF string
	}
	if res.StatusCode != 200 || json.NewDecoder(res.Body).Decode(&user) != nil || user.User == "" || user.CSRF == "" {
		writeError(w, r, 503, "identity", "请稍后重试。")
		return r, false
	}
	if write && r.Header.Get("X-Aisle-CSRF") != user.CSRF {
		writeError(w, r, 403, "csrf", "请刷新页面。")
		return r, false
	}
	return r.WithContext(context.WithValue(r.Context(), accountKey{}, user.User)), true
}
