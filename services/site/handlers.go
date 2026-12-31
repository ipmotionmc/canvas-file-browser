package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"golang.org/x/crypto/bcrypt"

	"bohu/site/stats"
	"bohu/site/works"
)

const (
	cookieName = "bohu_session"
	sessionTTL = 30 * 24 * time.Hour
)

type Server struct {
	// Works are what people published with a link, served on a host of its own. nil when that is off.
	Works        *works.Server
	Store        *Store
	Quota        *Quota
	Prefix       string // the path the site's API is served under, e.g. /canvas/api
	CookiePath   string // e.g. /canvas/
	SecureCookie bool
	// ServiceToken is the generation service's, for charging media credits; empty turns those routes off.
	ServiceToken string
	// Stats counts downloads and what clients report. nil when its file could not be opened: the site works without it.
	Stats  *stats.Store
	limits limiter
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	p := s.Prefix
	mux.HandleFunc("GET "+p+"/healthz", func(w http.ResponseWriter, r *http.Request) { reply(w, 200, map[string]bool{"ok": true}) })
	// The download page's buttons: counted in the access log, then the installer from the CDN.
	mux.HandleFunc("GET "+p+"/download/{platform}", s.download)
	mux.HandleFunc("POST "+p+"/auth/register", s.register)
	mux.HandleFunc("POST "+p+"/auth/login", s.login)
	mux.HandleFunc("POST "+p+"/auth/logout", s.logout)
	mux.HandleFunc("GET "+p+"/me", s.me)
	mux.HandleFunc("POST "+p+"/me/gifts/read", s.readGifts)
	mux.HandleFunc("GET "+p+"/admin/stats", s.admin(s.adminStats))
	mux.HandleFunc("GET "+p+"/admin/works", s.admin(s.adminWorks))
	mux.HandleFunc("POST "+p+"/admin/works", s.admin(s.adminChangeWorks))
	// The desktop client signs in with a bearer token per device instead of a cookie.
	mux.HandleFunc("POST "+p+"/device/login", s.deviceLogin)
	mux.HandleFunc("GET "+p+"/device/me", s.deviceMe)
	mux.HandleFunc("POST "+p+"/device/credential", s.deviceCredential)
	mux.HandleFunc("POST "+p+"/device/logout", s.deviceLogout)
	// What clients count about their use, without saying whose it is.
	mux.HandleFunc("POST "+p+"/device/reports", s.deviceReports)
	// Browser sign-in: the website approves for its signed-in user, the client trades the code.
	mux.HandleFunc("POST "+p+"/device/authorize", s.deviceAuthorize)
	mux.HandleFunc("POST "+p+"/device/token", s.deviceToken)
	// The generation service charges media credits for a signed-in client.
	mux.HandleFunc("POST "+p+"/internal/media/hold", s.mediaHold)
	mux.HandleFunc("POST "+p+"/internal/media/settle", s.mediaSettle)
	mux.HandleFunc("POST "+p+"/internal/media/release", s.mediaRelease)
	mux.HandleFunc("POST "+p+"/internal/media/whoami", s.mediaWhoami)
	return guard(p, mux)
}

// guard: JSON only, no caching, and a header a cross-site form can't send on
// the cookie routes' writes. The device routes carry no cookie, so a forged
// form has nothing to ride on there.
func guard(prefix string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		// /device/authorize rides on the website's cookie, so it keeps the header check.
		device := strings.HasPrefix(r.URL.Path, prefix+"/device/") && r.URL.Path != prefix+"/device/authorize" ||
			strings.HasPrefix(r.URL.Path, prefix+"/internal/")
		if r.Method == http.MethodPost && !device && r.Header.Get("X-Requested-With") != "bohu-site" {
			fail(w, 403, "forbidden", "请求来源不正确")
			return
		}
		start := time.Now()
		next.ServeHTTP(w, r)
		log.Printf("%s %s %s", r.Method, r.URL.Path, time.Since(start).Round(time.Millisecond))
	})
}

func reply(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, status int, code, msg string) {
	reply(w, status, map[string]any{"error": map[string]string{"code": code, "message": msg}})
}

func readJSON(r *http.Request, v any) bool {
	data, err := io.ReadAll(io.LimitReader(r.Body, 64<<10))
	return err == nil && json.Unmarshal(data, v) == nil
}

// clientIP trusts X-Real-IP only from the local reverse proxy.
func clientIP(r *http.Request) string {
	host, _, _ := net.SplitHostPort(r.RemoteAddr)
	if ip := net.ParseIP(host); ip != nil && ip.IsLoopback() {
		if real := strings.TrimSpace(r.Header.Get("X-Real-IP")); real != "" {
			return real
		}
	}
	return host
}

// limiter allows n attempts per window for a key (an IP, an email).
type limiter struct {
	mu   sync.Mutex
	hits map[string][]time.Time
}

func (l *limiter) allow(key string, n int, window time.Duration) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.hits == nil {
		l.hits = map[string][]time.Time{}
	}
	cut := time.Now().Add(-window)
	kept := l.hits[key][:0]
	for _, t := range l.hits[key] {
		if t.After(cut) {
			kept = append(kept, t)
		}
	}
	if len(kept) >= n {
		l.hits[key] = kept
		return false
	}
	l.hits[key] = append(kept, time.Now())
	return true
}

var emailRe = regexp.MustCompile(`^[^@\s]{1,64}@[^@\s]+\.[^@\s]{2,}$`)

func (s *Server) setSession(w http.ResponseWriter, token string) {
	http.SetCookie(w, &http.Cookie{Name: cookieName, Value: token, Path: s.CookiePath, HttpOnly: true, Secure: s.SecureCookie,
		SameSite: http.SameSiteLaxMode, MaxAge: int(sessionTTL.Seconds())})
}

func (s *Server) user(r *http.Request) *User {
	c, err := r.Cookie(cookieName)
	if err != nil || len(c.Value) != 64 {
		return nil
	}
	u, err := s.Store.SessionUser(c.Value)
	if err != nil {
		return nil
	}
	return u
}

// link makes sure the user has a quota center account; a failure is retried on the next /me.
func (s *Server) link(ctx context.Context, u *User) {
	if u.AccountID != "" {
		return
	}
	acc, err := s.Quota.Upsert(ctx, u)
	if err != nil {
		log.Printf("link %s: %v", u.ID, err)
		return
	}
	if s.Store.Link(u.ID, acc.ID) == nil {
		u.AccountID = acc.ID
	}
}

func (s *Server) register(w http.ResponseWriter, r *http.Request) {
	var in struct{ Email, Password, Name string }
	if !readJSON(r, &in) {
		fail(w, 400, "invalid_request", "请求格式不正确")
		return
	}
	if !s.limits.allow("reg:"+clientIP(r), 5, 10*time.Minute) {
		fail(w, 429, "too_many_requests", "注册太频繁，请稍后再试")
		return
	}
	in.Email = strings.ToLower(strings.TrimSpace(in.Email))
	in.Name = strings.TrimSpace(in.Name)
	if in.Name == "" {
		in.Name = strings.Split(in.Email, "@")[0]
	}
	switch {
	case !emailRe.MatchString(in.Email):
		fail(w, 422, "invalid_email", "请输入有效的邮箱")
		return
	case utf8.RuneCountInString(in.Password) < 8 || len(in.Password) > 128:
		fail(w, 422, "weak_password", "密码至少 8 位")
		return
	case utf8.RuneCountInString(in.Name) > 30:
		fail(w, 422, "invalid_name", "昵称不超过 30 个字")
		return
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(in.Password), bcrypt.DefaultCost)
	if err != nil {
		fail(w, 500, "internal", "注册失败，请稍后再试")
		return
	}
	u, err := s.Store.CreateUser(in.Email, in.Name, string(hash))
	if err != nil {
		if strings.Contains(err.Error(), "UNIQUE") {
			fail(w, 409, "email_taken", "这个邮箱已经注册过了，请直接登录")
			return
		}
		fail(w, 500, "internal", "注册失败，请稍后再试")
		return
	}
	s.link(r.Context(), u)
	token, err := s.Store.NewSession(u.ID, sessionTTL)
	if err != nil {
		fail(w, 500, "internal", "注册成功，请登录")
		return
	}
	s.setSession(w, token)
	s.writeMe(w, r, u, 201)
}

// checkPassword answers the user an email and password belong to, or writes why not.
func (s *Server) checkPassword(w http.ResponseWriter, r *http.Request, email, password string) *User {
	email = strings.ToLower(strings.TrimSpace(email))
	if !s.limits.allow("login:"+clientIP(r), 20, 10*time.Minute) || !s.limits.allow("login:"+email, 8, 10*time.Minute) {
		fail(w, 429, "too_many_requests", "尝试次数太多，请 10 分钟后再试")
		return nil
	}
	u, err := s.Store.UserByEmail(email)
	if err != nil {
		bcrypt.CompareHashAndPassword([]byte("$2a$10$CwTycUXWue0Thq9StjUM0uJ8.Nq3Zpt0g5bWN2bEN0HOtvd9DbNKu"), []byte(password)) // same time either way
		fail(w, 401, "invalid_credentials", "邮箱或密码不正确")
		return nil
	}
	if bcrypt.CompareHashAndPassword([]byte(u.Hash), []byte(password)) != nil {
		fail(w, 401, "invalid_credentials", "邮箱或密码不正确")
		return nil
	}
	return u
}

func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	var in struct{ Email, Password string }
	if !readJSON(r, &in) {
		fail(w, 400, "invalid_request", "请求格式不正确")
		return
	}
	u := s.checkPassword(w, r, in.Email, in.Password)
	if u == nil {
		return
	}
	token, err := s.Store.NewSession(u.ID, sessionTTL)
	if err != nil {
		fail(w, 500, "internal", "登录失败，请稍后再试")
		return
	}
	s.setSession(w, token)
	s.writeMe(w, r, u, 200)
}

func (s *Server) logout(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie(cookieName); err == nil {
		s.Store.EndSession(c.Value)
	}
	http.SetCookie(w, &http.Cookie{Name: cookieName, Value: "", Path: s.CookiePath, MaxAge: -1, HttpOnly: true, Secure: s.SecureCookie})
	reply(w, 200, map[string]bool{"ok": true})
}

func (s *Server) me(w http.ResponseWriter, r *http.Request) {
	u := s.user(r)
	if u == nil {
		fail(w, 401, "unauthorized", "请先登录")
		return
	}
	s.writeMe(w, r, u, 200)
}

// writeMe answers who the user is and what they have: the balance, the gifts
// they haven't seen, and whether their welcome gift is still being prepared
// (nothing granted yet: an operator reviews new users and grants by hand).
func (s *Server) writeMe(w http.ResponseWriter, r *http.Request, u *User, status int) {
	s.link(r.Context(), u)
	out := map[string]any{
		"user":    map[string]any{"id": u.ID, "email": u.Email, "name": u.Name, "created_at": u.CreatedAt},
		"admin":   u.Admin,
		"wallet":  nil,
		"space":   nil,
		"gift":    map[string]any{"state": "unavailable", "unread": []Grant{}},
		"records": []Grant{},
	}
	if u.AccountID != "" {
		acc, err := s.Quota.Account(r.Context(), u.AccountID)
		var qe *QuotaError
		if err == nil {
			unread, _, _ := s.Quota.Grants(r.Context(), u.AccountID, true, 10)
			records, total, _ := s.Quota.Grants(r.Context(), u.AccountID, false, 20)
			// Clients from before there was space would call a gift of it tokens.
			if r.URL.Query().Get("units") != "space" {
				unread, records = withoutSpace(unread), withoutSpace(records)
			}
			state := "received"
			switch {
			case acc.Status != "active":
				state = "disabled"
			case total == 0:
				state = "preparing"
			case len(unread) > 0:
				state = "new"
			}
			out["wallet"] = acc.Wallet
			out["space"] = s.space(u.ID, &acc.Wallet)
			out["gift"] = map[string]any{"state": state, "unread": unread}
			out["records"] = records
		} else if errors.As(err, &qe) {
			log.Printf("me %s: %v", u.ID, err)
		}
	}
	reply(w, status, out)
}

func withoutSpace(grants []Grant) []Grant {
	return slices.DeleteFunc(grants, func(g Grant) bool { return g.Unit == "space" })
}

func (s *Server) readGifts(w http.ResponseWriter, r *http.Request) {
	u := s.user(r)
	if u == nil {
		fail(w, 401, "unauthorized", "请先登录")
		return
	}
	var in struct {
		IDs []string `json:"ids"`
	}
	readJSON(r, &in)
	if u.AccountID == "" {
		reply(w, 200, map[string]bool{"ok": true})
		return
	}
	if err := s.Quota.MarkRead(r.Context(), u.AccountID, in.IDs); err != nil {
		log.Printf("mark read %s: %v", u.ID, err)
		fail(w, 502, "upstream", "暂时无法更新，请稍后再试")
		return
	}
	reply(w, 200, map[string]bool{"ok": true})
}

// ------------------------------------------------------------ desktop client

func (s *Server) device(w http.ResponseWriter, r *http.Request) (*User, string) {
	token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	token = strings.TrimSpace(token)
	if !ok || !strings.HasPrefix(token, "bd_") || len(token) != 67 {
		fail(w, 401, "unauthorized", "请在客户端重新登录唐伯虎账号")
		return nil, ""
	}
	u, err := s.Store.DeviceUser(token)
	if err != nil {
		fail(w, 401, "unauthorized", "请在客户端重新登录唐伯虎账号")
		return nil, ""
	}
	return u, token
}

func (s *Server) deviceLogin(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Email      string `json:"email"`
		Password   string `json:"password"`
		DeviceName string `json:"device_name"`
	}
	if !readJSON(r, &in) {
		fail(w, 400, "invalid_request", "请求格式不正确")
		return
	}
	u := s.checkPassword(w, r, in.Email, in.Password)
	if u == nil {
		return
	}
	name := strings.TrimSpace(in.DeviceName)
	if name == "" || utf8.RuneCountInString(name) > 60 {
		name = "桌面客户端"
	}
	token, err := s.Store.NewDevice(u.ID, name)
	if err != nil {
		fail(w, 500, "internal", "登录失败，请稍后再试")
		return
	}
	s.link(r.Context(), u)
	reply(w, 200, map[string]any{"token": token, "user": map[string]any{"id": u.ID, "email": u.Email, "name": u.Name}})
}

func (s *Server) deviceMe(w http.ResponseWriter, r *http.Request) {
	if u, _ := s.device(w, r); u != nil {
		s.writeMe(w, r, u, 200)
	}
}

// deviceCredential hands the client this user's own gateway key: the client then calls Magpie directly.
func (s *Server) deviceCredential(w http.ResponseWriter, r *http.Request) {
	u, _ := s.device(w, r)
	if u == nil {
		return
	}
	s.link(r.Context(), u)
	if u.AccountID == "" {
		fail(w, 503, "upstream", "暂时无法开通额度，请稍后再试")
		return
	}
	cred, err := s.Quota.Credential(r.Context(), u.AccountID)
	var qe *QuotaError
	if errors.As(err, &qe) && qe.Status == 403 {
		fail(w, 403, "account_disabled", "账户已暂停使用，如有疑问请联系我们")
		return
	}
	if err != nil {
		log.Printf("credential %s: %v", u.ID, err)
		fail(w, 502, "upstream", "暂时无法获取凭证，请稍后再试")
		return
	}
	reply(w, 200, cred)
}

func (s *Server) deviceLogout(w http.ResponseWriter, r *http.Request) {
	if _, token := s.device(w, r); token != "" {
		s.Store.EndDevice(token)
		reply(w, 200, map[string]bool{"ok": true})
	}
}

// loopbackCallback accepts only the client's own listener on this computer:
// http://127.0.0.1:<port>/callback (or localhost, [::1]). Nothing else can
// receive a code, so a page can't send one to another site.
func loopbackCallback(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "http" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || u.Path != "/callback" {
		return false
	}
	host, port := u.Hostname(), u.Port()
	if port == "" {
		return false
	}
	if n, err := strconv.Atoi(port); err != nil || n < 1024 || n > 65535 {
		return false
	}
	return host == "127.0.0.1" || host == "localhost" || host == "::1"
}

var challengeRe = regexp.MustCompile(`^[A-Za-z0-9_-]{43}$`)

// deviceAuthorize is the website's "授权" button: for the signed-in user, a
// one-time code bound to the client's PKCE challenge and its loopback address.
func (s *Server) deviceAuthorize(w http.ResponseWriter, r *http.Request) {
	u := s.user(r)
	if u == nil {
		fail(w, 401, "unauthorized", "请先登录")
		return
	}
	var in struct {
		RedirectURI   string `json:"redirect_uri"`
		State         string `json:"state"`
		CodeChallenge string `json:"code_challenge"`
		DeviceName    string `json:"device_name"`
	}
	if !readJSON(r, &in) {
		fail(w, 400, "invalid_request", "请求格式不正确")
		return
	}
	if !loopbackCallback(in.RedirectURI) || !challengeRe.MatchString(in.CodeChallenge) || in.State == "" || len(in.State) > 128 {
		fail(w, 422, "invalid_request", "授权请求无效，请从客户端重新发起登录")
		return
	}
	name := strings.TrimSpace(in.DeviceName)
	if name == "" || utf8.RuneCountInString(name) > 60 {
		name = "桌面客户端"
	}
	code, err := s.Store.NewDeviceCode(DeviceCode{UserID: u.ID, Challenge: in.CodeChallenge, RedirectURI: in.RedirectURI, DeviceName: name}, 5*time.Minute)
	if err != nil {
		fail(w, 500, "internal", "授权失败，请稍后再试")
		return
	}
	q := url.Values{"code": {code}, "state": {in.State}}
	reply(w, 200, map[string]string{"redirect": in.RedirectURI + "?" + q.Encode()})
}

// deviceToken trades a one-time code for a device token, given the verifier behind its challenge.
func (s *Server) deviceToken(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Code         string `json:"code"`
		CodeVerifier string `json:"code_verifier"`
		RedirectURI  string `json:"redirect_uri"`
	}
	if !readJSON(r, &in) || in.Code == "" || len(in.CodeVerifier) < 43 || len(in.CodeVerifier) > 128 {
		fail(w, 400, "invalid_request", "请求格式不正确")
		return
	}
	if !s.limits.allow("token:"+clientIP(r), 30, 10*time.Minute) {
		fail(w, 429, "too_many_requests", "尝试次数太多，请稍后再试")
		return
	}
	c, err := s.Store.TakeDeviceCode(in.Code)
	sum := sha256.Sum256([]byte(in.CodeVerifier))
	if err != nil || c.RedirectURI != in.RedirectURI || !hmac.Equal([]byte(base64.RawURLEncoding.EncodeToString(sum[:])), []byte(c.Challenge)) {
		fail(w, 400, "invalid_grant", "授权已失效，请在客户端重新登录")
		return
	}
	token, err := s.Store.NewDevice(c.UserID, c.DeviceName)
	if err != nil {
		fail(w, 500, "internal", "登录失败，请稍后再试")
		return
	}
	reply(w, 200, map[string]string{"token": token})
}
