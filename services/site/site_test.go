package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/http/cookiejar"
	"net/url"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

// fakeQuota is the quota center's app API, enough for the site: accounts by external id, grants.
type fakeQuota struct {
	mu       sync.Mutex
	accounts map[string]string // external id → account id
	grants   map[string][]Grant
}

func (f *fakeQuota) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if r.Header.Get("Authorization") != "Bearer app-secret" {
		w.WriteHeader(401)
		return
	}
	switch {
	case r.Method == "POST" && r.URL.Path == "/api/v1/accounts":
		var in struct{ ExternalID string `json:"external_id"` }
		json.NewDecoder(r.Body).Decode(&in)
		id, ok := f.accounts[in.ExternalID]
		if !ok {
			id = "acc_" + in.ExternalID
			f.accounts[in.ExternalID] = id
		}
		json.NewEncoder(w).Encode(map[string]any{"account": Account{ID: id, Status: "active"}, "created": !ok})
	case r.Method == "GET" && strings.HasSuffix(r.URL.Path, "/grants"):
		id := strings.Split(r.URL.Path, "/")[4]
		var out []Grant
		for _, g := range f.grants[id] {
			if r.URL.Query().Get("unread") != "true" || g.ReadAt == nil {
				out = append(out, g)
			}
		}
		json.NewEncoder(w).Encode(map[string]any{"data": out, "total": len(out)})
	case r.Method == "POST" && strings.HasSuffix(r.URL.Path, "/credential"):
		json.NewEncoder(w).Encode(Credential{BaseURL: "https://gw.example/v1", APIKey: "sk-test-" + strings.Split(r.URL.Path, "/")[4], Model: "codex/gpt-6.3-astra"})
	case r.Method == "POST" && strings.HasSuffix(r.URL.Path, "/mark-read"):
		id := strings.Split(r.URL.Path, "/")[4]
		read := int64(1)
		for i := range f.grants[id] {
			f.grants[id][i].ReadAt = &read
		}
		w.Write([]byte(`{"marked":1}`))
	case r.Method == "GET" && strings.HasPrefix(r.URL.Path, "/api/v1/accounts/"):
		id := strings.Split(r.URL.Path, "/")[4]
		var sum int64
		for _, g := range f.grants[id] {
			sum += g.Amount
		}
		json.NewEncoder(w).Encode(Account{ID: id, Status: "active", Wallet: Wallet{Granted: sum, Remaining: sum}})
	default:
		w.WriteHeader(404)
	}
}

func TestSignUpThenGift(t *testing.T) {
	fq := &fakeQuota{accounts: map[string]string{}, grants: map[string][]Grant{}}
	qc := httptest.NewServer(fq)
	defer qc.Close()
	store, err := openStore(filepath.Join(t.TempDir(), "s.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	srv := &Server{Store: store, Quota: &Quota{Base: qc.URL, Secret: "app-secret", Client: http.DefaultClient}, Prefix: "/canvas/api", CookiePath: "/canvas/"}
	site := httptest.NewServer(srv.Handler())
	defer site.Close()
	jar, _ := cookiejar.New(nil)
	c := &http.Client{Jar: jar}
	post := func(path, body string) (*http.Response, map[string]any) {
		req, _ := http.NewRequest("POST", site.URL+"/canvas/api"+path, bytes.NewBufferString(body))
		req.Header.Set("X-Requested-With", "bohu-site")
		res, err := c.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		var out map[string]any
		json.NewDecoder(res.Body).Decode(&out)
		return res, out
	}
	me := func() map[string]any {
		res, err := c.Get(site.URL + "/canvas/api/me")
		if err != nil {
			t.Fatal(err)
		}
		var out map[string]any
		json.NewDecoder(res.Body).Decode(&out)
		return out
	}

	res, out := post("/auth/register", `{"email":"Lin@Example.com","password":"short","name":"林"}`)
	if res.StatusCode != 422 {
		t.Fatalf("a short password must be refused, got %d", res.StatusCode)
	}
	res, out = post("/auth/register", `{"email":"Lin@Example.com","password":"long enough 1","name":"林小满"}`)
	if res.StatusCode != 201 {
		t.Fatalf("register: %d %v", res.StatusCode, out)
	}
	if out["gift"].(map[string]any)["state"] != "preparing" {
		t.Fatalf("a new user with nothing granted waits for the gift: %v", out["gift"])
	}
	if len(fq.accounts) != 1 {
		t.Fatal("registering must create the quota center account")
	}
	if res, _ := post("/auth/register", `{"email":"lin@example.com","password":"long enough 1"}`); res.StatusCode != 409 {
		t.Fatal("the same email can't register twice")
	}

	// An operator grants the welcome gift in the quota center.
	fq.mu.Lock()
	fq.grants["acc_"+out["user"].(map[string]any)["id"].(string)] = []Grant{{ID: "gr_1", Amount: 20_000_000, Kind: "signup", Title: "新用户礼包"}}
	fq.mu.Unlock()
	m := me()
	gift := m["gift"].(map[string]any)
	if gift["state"] != "new" || len(gift["unread"].([]any)) != 1 || m["wallet"].(map[string]any)["granted"].(float64) != 20_000_000 {
		t.Fatalf("after the grant the user sees it: %v", m)
	}
	if res, _ := post("/me/gifts/read", `{}`); res.StatusCode != 200 {
		t.Fatal("mark read")
	}
	if me()["gift"].(map[string]any)["state"] != "received" {
		t.Fatal("a seen gift is no longer new")
	}

	post("/auth/logout", `{}`)
	if res, _ := c.Get(site.URL + "/canvas/api/me"); res.StatusCode != 401 {
		t.Fatal("logged out")
	}
	if res, _ := post("/auth/login", `{"email":"lin@example.com","password":"wrong password"}`); res.StatusCode != 401 {
		t.Fatal("a wrong password is refused")
	}
	if res, _ := post("/auth/login", `{"email":"LIN@example.com","password":"long enough 1"}`); res.StatusCode != 200 {
		t.Fatal("login with any letter case of the email")
	}
	req, _ := http.NewRequest("POST", site.URL+"/canvas/api/auth/logout", nil)
	if res, _ := c.Do(req); res.StatusCode != 403 {
		t.Fatal("a write without the site's header is refused")
	}
}

func TestDeviceSignIn(t *testing.T) {
	fq := &fakeQuota{accounts: map[string]string{}, grants: map[string][]Grant{}}
	qc := httptest.NewServer(fq)
	defer qc.Close()
	store, _ := openStore(filepath.Join(t.TempDir(), "s.sqlite"))
	srv := &Server{Store: store, Quota: &Quota{Base: qc.URL, Secret: "app-secret", Client: http.DefaultClient}, Prefix: "/canvas/api", CookiePath: "/canvas/"}
	site := httptest.NewServer(srv.Handler())
	defer site.Close()
	call := func(method, path, token, body string) (int, map[string]any) {
		req, _ := http.NewRequest(method, site.URL+"/canvas/api"+path, bytes.NewBufferString(body))
		if path == "/auth/register" {
			req.Header.Set("X-Requested-With", "bohu-site")
		}
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		var out map[string]any
		json.NewDecoder(res.Body).Decode(&out)
		return res.StatusCode, out
	}
	call("POST", "/auth/register", "", `{"email":"desk@example.com","password":"long enough 1","name":"桌面"}`)
	if code, _ := call("POST", "/device/login", "", `{"email":"desk@example.com","password":"nope nope 1"}`); code != 401 {
		t.Fatalf("wrong password: %d", code)
	}
	code, out := call("POST", "/device/login", "", `{"email":"desk@example.com","password":"long enough 1","device_name":"MacBook"}`)
	if code != 200 {
		t.Fatalf("device login: %d %v", code, out)
	}
	token := out["token"].(string)
	if !strings.HasPrefix(token, "bd_") {
		t.Fatal("device token")
	}
	if code, m := call("GET", "/device/me", token, ""); code != 200 || m["user"].(map[string]any)["name"] != "桌面" {
		t.Fatalf("device me: %d %v", code, m)
	}
	code, cred := call("POST", "/device/credential", token, "")
	if code != 200 || cred["api_key"] == "" || cred["model"] != "codex/gpt-6.3-astra" {
		t.Fatalf("credential: %d %v", code, cred)
	}
	if code, _ := call("GET", "/device/me", "bd_"+strings.Repeat("0", 64), ""); code != 401 {
		t.Fatal("an unknown token is refused")
	}
	call("POST", "/device/logout", token, "")
	if code, _ := call("GET", "/device/me", token, ""); code != 401 {
		t.Fatal("a signed-out device is refused")
	}
}

func TestBrowserAuthorization(t *testing.T) {
	fq := &fakeQuota{accounts: map[string]string{}, grants: map[string][]Grant{}}
	qc := httptest.NewServer(fq)
	defer qc.Close()
	store, _ := openStore(filepath.Join(t.TempDir(), "s.sqlite"))
	srv := &Server{Store: store, Quota: &Quota{Base: qc.URL, Secret: "app-secret", Client: http.DefaultClient}, Prefix: "/canvas/api", CookiePath: "/canvas/"}
	site := httptest.NewServer(srv.Handler())
	defer site.Close()
	jar, _ := cookiejar.New(nil)
	browser := &http.Client{Jar: jar}
	post := func(c *http.Client, path, body string) (int, map[string]any) {
		req, _ := http.NewRequest("POST", site.URL+"/canvas/api"+path, bytes.NewBufferString(body))
		req.Header.Set("X-Requested-With", "bohu-site")
		res, err := c.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		var out map[string]any
		json.NewDecoder(res.Body).Decode(&out)
		return res.StatusCode, out
	}
	verifier := strings.Repeat("v", 50)
	sum := sha256.Sum256([]byte(verifier))
	challenge := base64.RawURLEncoding.EncodeToString(sum[:])
	authorize := func(redirect string) (int, map[string]any) {
		return post(browser, "/device/authorize", `{"redirect_uri":"`+redirect+`","state":"s1","code_challenge":"`+challenge+`","device_name":"Mac"}`)
	}
	if code, _ := authorize("http://127.0.0.1:53111/callback"); code != 401 {
		t.Fatal("authorizing needs the website sign-in")
	}
	post(browser, "/auth/register", `{"email":"auth@example.com","password":"long enough 1"}`)
	for _, bad := range []string{"https://evil.example/callback", "http://127.0.0.1:53111/other", "http://evil.example:53111/callback", "http://127.0.0.1/callback"} {
		if code, _ := authorize(bad); code != 422 {
			t.Fatalf("%s must be refused, got %d", bad, code)
		}
	}
	code, out := authorize("http://127.0.0.1:53111/callback")
	if code != 200 {
		t.Fatalf("authorize: %d %v", code, out)
	}
	back, _ := url.Parse(out["redirect"].(string))
	if back.Host != "127.0.0.1:53111" || back.Query().Get("state") != "s1" || back.Query().Get("code") == "" {
		t.Fatalf("redirect: %v", back)
	}
	grant := back.Query().Get("code")
	trade := func(verifier, redirect string) (int, map[string]any) {
		return post(http.DefaultClient, "/device/token", `{"code":"`+grant+`","code_verifier":"`+verifier+`","redirect_uri":"`+redirect+`"}`)
	}
	if code, _ := trade(strings.Repeat("w", 50), "http://127.0.0.1:53111/callback"); code != 400 {
		t.Fatal("a wrong verifier is refused")
	}
	// The failed try used the code up: a stolen code is worth one guess.
	if code, _ := trade(verifier, "http://127.0.0.1:53111/callback"); code != 400 {
		t.Fatal("a code is used once, even by a failed try")
	}
	_, out = authorize("http://127.0.0.1:53111/callback")
	back, _ = url.Parse(out["redirect"].(string))
	grant = back.Query().Get("code")
	code, out = trade(verifier, "http://127.0.0.1:53111/callback")
	if code != 200 || !strings.HasPrefix(out["token"].(string), "bd_") {
		t.Fatalf("token: %d %v", code, out)
	}
	if code, _ := trade(verifier, "http://127.0.0.1:53111/callback"); code != 400 {
		t.Fatal("a code is used once")
	}
	req, _ := http.NewRequest("GET", site.URL+"/canvas/api/device/me", nil)
	req.Header.Set("Authorization", "Bearer "+out["token"].(string))
	if res, _ := http.DefaultClient.Do(req); res.StatusCode != 200 {
		t.Fatal("the traded token signs the device in")
	}
}
