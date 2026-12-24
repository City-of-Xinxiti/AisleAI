package gateway

import (
	"bytes"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

func mac(key, msg string) string {
	h := hmac.New(sha256.New, []byte(key))
	h.Write([]byte(msg))
	return hex.EncodeToString(h.Sum(nil))
}

func signRank(r *http.Request, key, user string, body []byte) {
	stamp := strconv.FormatInt(time.Now().Unix(), 10)
	sum := sha256.Sum256(body)
	payload := strings.Join([]string{r.Method, strings.TrimPrefix(strings.TrimPrefix(r.URL.EscapedPath(), "/api/rank"), "/api/pilot"), r.URL.RawQuery, user, stamp, r.Header.Get("X-Gateway-Request-ID"), r.Header.Get("X-Rank-Shadow"), hex.EncodeToString(sum[:])}, "\n")
	r.Header.Set("X-Aisle-User", user)
	r.Header.Set("X-Aisle-Time", stamp)
	r.Header.Set("X-Aisle-Signature", mac(key, payload))
}

type limits struct {
	sync.Mutex
	minute int64
	counts map[string]int
}

func (l *limits) allow(ip, user string) bool {
	l.Lock()
	defer l.Unlock()
	minute := time.Now().Unix() / 60
	if minute != l.minute {
		l.minute = minute
		l.counts = make(map[string]int)
	}
	if (strings.HasPrefix(user, "auth:") && l.counts[user] >= 15) || l.counts[ip] >= 1200 || l.counts[user] >= 300 || len(l.counts) >= 50000 {
		return false
	}
	l.counts[ip]++
	l.counts[user]++
	return true
}

func (l *limits) prepare(w http.ResponseWriter, r *http.Request, key string) bool {
	for _, k := range []string{"X-Aisle-Allocation", "X-Aisle-Allocation-Sig", "X-Aisle-User", "X-Aisle-Time", "X-Aisle-Signature", "X-Rank-Shadow"} {
		r.Header.Del(k)
	}
	if key == "" {
		return true
	}
	r.Header.Del("X-Aisle-Visitor")
	user, _ := r.Context().Value(accountKey{}).(string)
	if c, err := r.Cookie("aisle_session"); err == nil && user == "" {
		p := strings.Split(c.Value, ".")
		if len(p) == 3 && hmac.Equal([]byte(p[2]), []byte(mac(key, "visitor:"+p[0]+"."+p[1]))) {
			if expiry, err := strconv.ParseInt(p[1], 10, 64); err == nil && expiry > time.Now().Unix() {
				user = p[0]
			}
		}
	}
	if user == "" {
		token := make([]byte, 16)
		if _, err := rand.Read(token); err != nil {
			writeError(w, r, 503, "unavailable", "Try again")
			return false
		}
		user = hex.EncodeToString(token)
		value := user + "." + strconv.FormatInt(time.Now().Add(30*24*time.Hour).Unix(), 10)
		http.SetCookie(w, &http.Cookie{Name: "aisle_session", Value: value + "." + mac(key, "visitor:"+value), Path: "/", HttpOnly: true, Secure: r.TLS != nil, SameSite: http.SameSiteLaxMode, MaxAge: 2592000})
	}
	ip, _, _ := net.SplitHostPort(r.RemoteAddr)
	bucket := user
	if r.Method == "POST" && strings.HasPrefix(r.URL.Path, "/api/rank/v1/auth/") {
		bucket = "auth:" + ip
	}
	if !l.allow(ip, bucket) {
		writeError(w, r, 429, "busy", "Try again shortly")
		return false
	}
	r.Header.Del("Cookie")
	r.Header.Del("Authorization")
	var body []byte
	if r.Body != nil {
		data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 16384))
		r.Body.Close()
		if err != nil {
			writeError(w, r, 413, "body_limit", "Request too large")
			return false
		}
		if len(data) > 0 {
			r.Body = io.NopCloser(bytes.NewReader(data))
		} else {
			r.Body = http.NoBody
		}
		body = data
	}
	q := r.URL.Query()
	if r.URL.Path == "/api/rank/v1/products/search" || r.URL.Path == "/api/rank/v1/recommendations" {
		q.Set("user_id", user)
	}
	r.URL.RawQuery = q.Encode()
	r.Header.Set("X-Gateway-Request-ID", requestID(r))
	signRank(r, key, user, body)
	return true
}
