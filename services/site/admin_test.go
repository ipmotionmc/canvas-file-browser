package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"bohu/site/stats"
)

func TestOnlyAdminsSeeTheStatistics(t *testing.T) {
	dir := t.TempDir()
	// A database from before there were admins.
	old, _ := sql.Open("sqlite", filepath.Join(dir, "site.sqlite"))
	if _, err := old.Exec(`CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL, password_hash TEXT NOT NULL, account_id TEXT, created_at INTEGER NOT NULL, last_login_at INTEGER);
		INSERT INTO users(id, email, name, password_hash, created_at) VALUES ('u_1', 'lin@example.com', '林', 'x', 1)`); err != nil {
		t.Fatal(err)
	}
	old.Close()
	store, err := openStore(filepath.Join(dir, "site.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	counts, err := stats.Open(filepath.Join(dir, "stats.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	h := (&Server{Store: store, Stats: counts, Prefix: "/canvas/api"}).Handler()
	token, err := store.NewSession("u_1", time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	device, _ := store.NewDevice("u_1", "电脑")
	ask := func(change func(*http.Request)) int {
		r := httptest.NewRequest("GET", "/canvas/api/admin/stats?days=7", nil)
		change(r)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w.Code
	}
	signedIn := func(r *http.Request) { r.AddCookie(&http.Cookie{Name: cookieName, Value: token}) }
	if code := ask(func(*http.Request) {}); code != 401 {
		t.Fatal("signed out:", code)
	}
	if code := ask(signedIn); code != 403 {
		t.Fatal("a user:", code)
	}
	if err := command(dir, []string{"admin", "add", "someone@example.com"}); err == nil {
		t.Fatal("nobody was made an admin")
	}
	if err := command(dir, []string{"admin", "add", "Lin@example.com"}); err != nil {
		t.Fatal(err)
	}
	if code := ask(signedIn); code != 200 {
		t.Fatal("an admin:", code)
	}
	if code := ask(func(r *http.Request) { r.Header.Set("Authorization", "Bearer "+device) }); code != 401 {
		t.Fatal("an admin's client is not signed in here:", code)
	}
	command(dir, []string{"admin", "remove", "lin@example.com"})
	if code := ask(signedIn); code != 403 {
		t.Fatal("no longer an admin:", code)
	}
}

func TestWorksAreTheWebsites(t *testing.T) {
	var reported string
	status, space := "active", `,"space":{"limit":2}`
	quota := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == "PUT":
			body, _ := io.ReadAll(r.Body)
			reported = r.URL.Path + " " + string(body)
			io.WriteString(w, `{}`)
		case strings.HasSuffix(r.URL.Path, "/grants"):
			io.WriteString(w, `{"data":[{"id":"g1","amount":1024,"unit":"space","title":"空间"},{"id":"g2","amount":5,"unit":"token","title":"礼物"}],"total":2}`)
		default:
			io.WriteString(w, `{"id":"acc_1","status":"`+status+`","wallet":{"granted":5`+space+`}}`)
		}
	}))
	defer quota.Close()
	dir := t.TempDir()
	store, err := openStore(filepath.Join(dir, "site.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	user, _ := store.CreateUser("lin@example.com", "林", "x")
	store.Link(user.ID, "acc_1")
	cookie, _ := store.NewSession(user.ID, time.Hour)
	device, _ := store.NewDevice(user.ID, "电脑")
	srv := &Server{Store: store, Prefix: "/canvas/api", Quota: &Quota{Base: quota.URL, Client: http.DefaultClient}}
	ask := func(method, path, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, "/canvas/api"+path, strings.NewReader(body))
		r.Header.Set("X-Requested-With", "bohu-site")
		r.AddCookie(&http.Cookie{Name: cookieName, Value: cookie})
		w := httptest.NewRecorder()
		srv.Handler().ServeHTTP(w, r)
		return w
	}
	if w := ask("GET", "/admin/works", ""); w.Code != 403 {
		t.Fatal("not an admin:", w.Code)
	}
	command(dir, []string{"admin", "add", "lin@example.com"})
	if w := ask("GET", "/admin/works", ""); w.Code != 503 {
		t.Fatal("off:", w.Code)
	}

	t.Setenv("SHARE_ADDR", "127.0.0.1:0")
	published, shared, err := openWorks(dir, people{srv})
	if err != nil {
		t.Fatal(err)
	}
	defer published.Store.Close()
	srv.Works = published
	host := httptest.NewServer(shared.Handler)
	defer host.Close()
	published.Public = host.URL
	client := func(method, path, body string) (int, map[string]any) {
		r, _ := http.NewRequest(method, host.URL+path, strings.NewReader(body))
		r.Header.Set("Authorization", "Bearer "+device)
		res, err := http.DefaultClient.Do(r)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var out map[string]any
		json.NewDecoder(res.Body).Decode(&out)
		return res.StatusCode, out
	}
	text := "hello"
	sum := digest(text)
	begin := func(size int) (int, map[string]any) {
		return client("POST", "/_/v1/uploads", fmt.Sprintf(`{"title":"作品","files":[{"path":"a.txt","size":%d,"sha256":"%s"}]}`, size, sum))
	}
	if code, out := begin(3 << 20); code != 413 {
		t.Fatal("two megabytes are all there is:", code, out)
	}
	_, out := begin(len(text))
	up := out["upload"].(string)
	client("PUT", "/_/v1/uploads/"+up+"/files/"+sum+".txt", text)
	code, out := client("POST", "/_/v1/uploads/"+up+"/finish", "")
	if code != 200 {
		t.Fatal(code, out)
	}
	link := out["work"].(map[string]any)["url"].(string)
	published.Sweep(context.Background())
	if reported != `/api/v1/accounts/acc_1/space {"used_bytes":5}` {
		t.Fatal(reported)
	}

	// The website's own address serves none of it, and the works' address none of the website.
	if w := httptest.NewRecorder(); true {
		srv.Handler().ServeHTTP(w, httptest.NewRequest("GET", strings.TrimPrefix(link, host.URL), nil))
		if w.Code != 404 {
			t.Fatal("a page of a user on the website's own address:", w.Code)
		}
	}
	if code, _ := client("GET", "/canvas/api/me", ""); code != 404 {
		t.Fatal(code)
	}

	var me struct {
		Space   map[string]int64
		Records []Grant
	}
	json.Unmarshal(ask("GET", "/me", "").Body.Bytes(), &me)
	if me.Space["used"] != 5 || me.Space["limit"] != 2<<20 || len(me.Records) != 1 || me.Records[0].Unit != "token" {
		t.Fatalf("%+v", me)
	}
	if body := ask("GET", "/me?units=space", "").Body.String(); !strings.Contains(body, `"unit":"space"`) {
		t.Fatal(body)
	}

	id := strings.Split(strings.TrimPrefix(link, host.URL), "/")[2]
	if w := ask("POST", "/admin/works", `{"action":"disable","id":"`+id+`"}`); w.Code != 422 || !strings.Contains(w.Body.String(), "请写明原因") {
		t.Fatal(w.Code, w.Body)
	}
	if w := ask("POST", "/admin/works", `{"action":"disable","id":"`+id+`","value":"侵权"}`); w.Code != 200 {
		t.Fatal(w.Code, w.Body)
	}
	if w := ask("GET", "/admin/works", ""); w.Code != 200 || !strings.Contains(w.Body.String(), `"email":"lin@example.com"`) || !strings.Contains(w.Body.String(), "侵权") {
		t.Fatal(w.Code, w.Body)
	}
	if res, _ := http.Get(link); res.StatusCode != 410 {
		t.Fatal(res.Status)
	}
	if err := command(dir, []string{"works", "enable", id}); err != nil {
		t.Fatal(err)
	}
	if res, _ := http.Get(link); res.StatusCode != 200 {
		t.Fatal(res.Status)
	}

	status = "disabled"
	if code, out := begin(1); code != 403 {
		t.Fatal(code, out)
	}
	// A quota center from before there was space: everyone keeps what they had.
	status, space = "active", ""
	if code, out := begin(len(text)); code != 200 {
		t.Fatal(code, out)
	}
}

func TestDownloadsFromBefore(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "counts.json")
	os.WriteFile(file, []byte(`{"offset": 9, "tail": "x", "totals": {"2026-12-29  windows  0.1.7": [1, 0, 0, 0, 3], "2026-12-18  mac      0.1.3": [1, 1, 0, 0], "2026-12-28  mac      0.1.7": [0, 0, 1, 0, 0]}}`), 0o600)
	for range 2 {
		if err := command(dir, []string{"stats", "downloads", file}); err != nil {
			t.Fatal(err)
		}
	}
	counts, err := stats.Open(filepath.Join(dir, "stats.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer counts.Close()
	if sum, _ := counts.Summary(context.Background(), 1); sum.Total["download"] != 4 {
		t.Fatalf("%+v", sum.Total)
	}
	if err := command(dir, []string{"nonsense"}); err == nil {
		t.Fatal("a wrong command says how it goes")
	}
}
