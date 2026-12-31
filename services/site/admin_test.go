package main

import (
	"context"
	"database/sql"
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

func TestAdminsLookAfterPublishedWorks(t *testing.T) {
	var got string
	share := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer both-know" {
			t.Error("the token of the two services")
		}
		if r.Method == "POST" {
			body, _ := io.ReadAll(r.Body)
			got = string(body)
			w.WriteHeader(422)
			io.WriteString(w, `{"error":{"code":"refused","message":"请写明原因"}}`)
			return
		}
		io.WriteString(w, `{"users":[{"id":"u_x","name":"林"},{"id":"gone","name":"无"}],"works":[]}`)
	}))
	defer share.Close()
	dir := t.TempDir()
	store, err := openStore(filepath.Join(dir, "site.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	user, _ := store.CreateUser("lin@example.com", "林", "x")
	store.db.Exec("UPDATE users SET id = 'u_x' WHERE id = ?", user.ID)
	token, _ := store.NewSession("u_x", time.Hour)
	srv := &Server{Store: store, Prefix: "/canvas/api"}
	ask := func(method, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, "/canvas/api/admin/works", strings.NewReader(body))
		r.Header.Set("X-Requested-With", "bohu-site")
		r.AddCookie(&http.Cookie{Name: cookieName, Value: token})
		w := httptest.NewRecorder()
		srv.Handler().ServeHTTP(w, r)
		return w
	}
	if w := ask("GET", ""); w.Code != 403 {
		t.Fatal("not an admin:", w.Code)
	}
	command(dir, []string{"admin", "add", "lin@example.com"})
	if w := ask("GET", ""); w.Code != 503 {
		t.Fatal("no service:", w.Code)
	}
	srv.Share = &Share{Base: share.URL, Token: "both-know", Client: http.DefaultClient}
	if w := ask("GET", ""); w.Code != 200 || !strings.Contains(w.Body.String(), `"email":"lin@example.com"`) || !strings.Contains(w.Body.String(), `"email":""`) {
		t.Fatal(w.Code, w.Body)
	}
	if w := ask("POST", `{"action":"block","id":"u_x"}`); w.Code != 422 || !strings.Contains(w.Body.String(), "请写明原因") || got != `{"action":"block","id":"u_x","value":""}` {
		t.Fatal(w.Code, w.Body, got)
	}
	share.Close()
	if w := ask("GET", ""); w.Code != 502 {
		t.Fatal("the service is away:", w.Code)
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
