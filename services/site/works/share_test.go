package works

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

const anna, ben = "bd_" + "a", "bd_" + "b"

func token(who string) string { return who + strings.Repeat("0", 67-len(who)) }

// world is what the website tells the works about people.
type world struct {
	mu     sync.Mutex
	limits map[string]int64
	err    error
	used   map[string]int64
}

func (w *world) Of(t string) (Account, error) {
	switch t {
	case token(anna):
		return Account{"u_anna", "安娜"}, nil
	case token(ben):
		return Account{"u_ben", "本"}, nil
	case token("bd_c"):
		return Account{"u_cut", "停"}, nil
	}
	return Account{}, ErrSignedOut
}
func (w *world) Space(_ context.Context, user string) (int64, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if user == "u_cut" {
		return 0, ErrSuspended
	}
	if n, ok := w.limits[user]; ok && w.err == nil {
		return n, nil
	}
	return 1000, w.err
}
func (w *world) Used(_ context.Context, user string, bytes int64) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.err == nil {
		w.used[user] = bytes
	}
	return w.err
}

type rig struct {
	t     *testing.T
	srv   *Server
	http  *httptest.Server
	files string
	world *world
}

func newRig(t *testing.T) *rig {
	t.Helper()
	dir := t.TempDir()
	store, err := Open(filepath.Join(dir, "works.sqlite"), 1000)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })
	r := &rig{t: t, files: filepath.Join(dir, "files"), world: &world{limits: map[string]int64{}, used: map[string]int64{}}}
	r.srv = &Server{Store: store, Files: Disk(r.files), FileLimit: 600, People: r.world}
	r.http = httptest.NewServer(r.srv.Handler())
	r.srv.Public = r.http.URL
	t.Cleanup(r.http.Close)
	return r
}

func (r *rig) call(who, method, path string, body []byte) (int, map[string]any) {
	r.t.Helper()
	req, _ := http.NewRequest(method, r.http.URL+path, bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+token(who))
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		r.t.Fatal(err)
	}
	defer res.Body.Close()
	var out map[string]any
	if err := json.NewDecoder(res.Body).Decode(&out); err != nil {
		r.t.Fatal(method, path, res.Status, err)
	}
	return res.StatusCode, out
}

func sum(text string) string { h := sha256.Sum256([]byte(text)); return hex.EncodeToString(h[:]) }

func (r *rig) begin(who, work, entry string, files map[string]string) (int, map[string]any) {
	list := []File{}
	for path, text := range files {
		list = append(list, File{Path: path, Size: int64(len(text)), SHA256: sum(text)})
	}
	body, _ := json.Marshal(map[string]any{"work": work, "title": "作品", "entry": entry, "files": list})
	return r.call(who, "POST", "/_/v1/uploads", body)
}

// publish goes the client's way and answers the work and how many files had to be sent.
func (r *rig) publish(who, work, entry string, files map[string]string) (map[string]any, int) {
	r.t.Helper()
	status, out := r.begin(who, work, entry, files)
	if status != 200 {
		r.t.Fatal(status, out)
	}
	missing := out["missing"].([]any)
	for _, m := range missing {
		target := m.(map[string]any)
		for _, text := range files {
			if sum(text) == target["sha256"] {
				if status, got := r.call(who, "PUT", strings.TrimPrefix(target["url"].(string), r.http.URL), []byte(text)); status != 200 {
					r.t.Fatal(status, got)
				}
				break
			}
		}
	}
	status, done := r.call(who, "POST", "/_/v1/uploads/"+out["upload"].(string)+"/finish", nil)
	if status != 200 {
		r.t.Fatal(status, done)
	}
	return done["work"].(map[string]any), len(missing)
}

func get(t *testing.T, address string, header ...string) (*http.Response, string) {
	t.Helper()
	req, _ := http.NewRequest("GET", address, nil)
	for i := 0; i+1 < len(header); i += 2 {
		req.Header.Set(header[i], header[i+1])
	}
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	return res, string(body)
}

func code(out map[string]any) any { return out["error"].(map[string]any)["code"] }

func (r *rig) onDisk() (n int) {
	filepath.Walk(r.files, func(_ string, info os.FileInfo, err error) error {
		if err == nil && !info.IsDir() {
			n++
		}
		return nil
	})
	return
}

func TestPublishUpdateDelete(t *testing.T) {
	r := newRig(t)
	page := map[string]string{"index.html": "<!doctype html><html><head lang=x><title>一</title></head><body>第一版</body></html>", "css/a.css": "body{}", "a.mp4": strings.Repeat("v", 300)}
	work, sent := r.publish(anna, "", "index.html", page)
	if sent != 3 || work["version"] != 1.0 || work["files"] != 3.0 {
		t.Fatal(work, sent)
	}
	link := work["url"].(string)
	res, body := get(t, link)
	if res.StatusCode != 200 || !strings.Contains(body, "第一版") || !strings.Contains(body, `<head lang=x><script src="/_/page.js" data-work="`) {
		t.Fatal(res.Status, body)
	}
	if csp := res.Header.Get("Content-Security-Policy"); !strings.HasPrefix(csp, "sandbox ") || strings.Contains(csp, "allow-same-origin") {
		t.Fatal("a page must run apart from every other site:", csp)
	}
	tag := res.Header.Get("ETag")
	if res, _ := get(t, link, "If-None-Match", "W/"+tag); res.StatusCode != 304 {
		t.Fatal(res.Status)
	}
	if res, body := get(t, link+"a.mp4", "Range", "bytes=10-19"); res.StatusCode != 206 || len(body) != 10 || res.Header.Get("Content-Type") != "video/mp4" {
		t.Fatal(res.Status, res.Header, body)
	}
	if res, _ := get(t, link+"css/a.css"); res.Header.Get("Content-Type") != "text/css; charset=utf-8" || res.Header.Get("Access-Control-Allow-Origin") != "*" {
		t.Fatal(res.Header)
	}

	// An update sends only what changed, and the link stays.
	page["index.html"] = "<p>第二版</p>"
	next, sent := r.publish(anna, work["id"].(string), "index.html", page)
	if sent != 1 || next["url"] != link || next["version"] != 2.0 {
		t.Fatal(next, sent)
	}
	res, body = get(t, link, "If-None-Match", tag)
	if res.StatusCode != 200 || !strings.HasPrefix(body, "<script") || !strings.Contains(body, "第二版") {
		t.Fatal(res.Status, body)
	}
	r.srv.Sweep(context.Background())
	if n := r.onDisk(); n != 3 {
		t.Fatal("the replaced page should be gone:", n)
	}

	if status, out := r.call(ben, "DELETE", "/_/v1/works/"+work["id"].(string), nil); status != 404 {
		t.Fatal("only its author deletes a work", status, out)
	}
	if status, out := r.begin(ben, work["id"].(string), "", map[string]string{"x.txt": "x"}); status != 404 {
		t.Fatal("only its author updates a work", status, out)
	}
	status, out := r.call(anna, "DELETE", "/_/v1/works/"+work["id"].(string), nil)
	if status != 200 || out["usage"].(map[string]any)["used"] != 0.0 {
		t.Fatal(status, out)
	}
	r.srv.Sweep(context.Background())
	if res, _ := get(t, link); res.StatusCode != 404 || r.onDisk() != 0 {
		t.Fatal(res.Status, r.onDisk())
	}
}

func TestCapacity(t *testing.T) {
	r := newRig(t)
	work, _ := r.publish(anna, "", "", map[string]string{"a.mp4": strings.Repeat("a", 600)})
	status, out := r.begin(anna, "", "", map[string]string{"b.mp4": strings.Repeat("b", 500)})
	if status != 413 || code(out) != "quota_exceeded" || out["usage"].(map[string]any)["used"] != 600.0 {
		t.Fatal(status, out)
	}
	if status, out := r.begin(anna, "", "", map[string]string{"b.mp4": strings.Repeat("b", 601)}); status != 413 || code(out) != "file_too_large" {
		t.Fatal(status, out)
	}
	// Replacing a work frees what it had.
	if work, _ = r.publish(anna, work["id"].(string), "", map[string]string{"b.mp4": strings.Repeat("b", 500), "c.mp4": strings.Repeat("c", 500)}); work["bytes"] != 1000.0 {
		t.Fatal(work)
	}
	if status, _ := r.begin(ben, "", "", map[string]string{"b.mp4": "b"}); status != 200 {
		t.Fatal("everyone has a limit of their own")
	}
	r.world.limits["u_anna"] = 1 << 20
	r.publish(anna, "", "", map[string]string{"d.mp4": strings.Repeat("d", 500)})
	_, list := r.call(anna, "GET", "/_/v1/works", nil)
	if u := list["usage"].(map[string]any); u["used"] != 1500.0 || u["limit"] != float64(1<<20) || len(list["works"].([]any)) != 2 {
		t.Fatal(list)
	}
}

func TestTwoUploadsCannotShareTheLastRoom(t *testing.T) {
	r := newRig(t)
	files := func(c string) map[string]string { return map[string]string{"a.mp4": strings.Repeat(c, 500)} }
	r.publish(anna, "", "", files("a"))
	_, one := r.begin(anna, "", "", files("b"))
	_, two := r.begin(anna, "", "", files("c"))
	ends := []int{}
	for c, up := range map[string]map[string]any{"b": one, "c": two} {
		target := up["missing"].([]any)[0].(map[string]any)["url"].(string)
		r.call(anna, "PUT", strings.TrimPrefix(target, r.http.URL), []byte(strings.Repeat(c, 500)))
		status, _ := r.call(anna, "POST", "/_/v1/uploads/"+up["upload"].(string)+"/finish", nil)
		ends = append(ends, status)
	}
	if ends[0] != 200 || ends[1] != 413 {
		t.Fatal(ends)
	}
}

func TestOnlyWholeFilesArePublished(t *testing.T) {
	r := newRig(t)
	_, out := r.begin(anna, "", "", map[string]string{"a.txt": "hello"})
	path := strings.TrimPrefix(out["missing"].([]any)[0].(map[string]any)["url"].(string), r.http.URL)
	finish := "/_/v1/uploads/" + out["upload"].(string) + "/finish"
	if status, out := r.call(anna, "PUT", path, []byte("hellO")); status != 422 {
		t.Fatal(status, out)
	}
	if status, out := r.call(anna, "POST", finish, nil); status != 409 {
		t.Fatal(status, out)
	}
	if status, _ := r.call(ben, "PUT", path, []byte("hello")); status != 404 {
		t.Fatal("an upload belongs to one person")
	}
	r.call(anna, "PUT", path, []byte("hello"))
	_, first := r.call(anna, "POST", finish, nil)
	_, again := r.call(anna, "POST", finish, nil) // The answer got lost on the way.
	if first["work"].(map[string]any)["id"] != again["work"].(map[string]any)["id"] {
		t.Fatal(first, again)
	}
	for _, bad := range []string{"../a.html", "/a.html", "a//b.html", ".env", "x/.git/config", `a\b.html`, ""} {
		if status, _ := r.begin(anna, "", "", map[string]string{bad: "x"}); status != 422 {
			t.Fatal(bad, status)
		}
	}
	if status, _ := r.begin(anna, "", "a.txt", map[string]string{"a.txt": "x"}); status != 422 {
		t.Fatal("a work opens a page, not a text")
	}
}

func TestWhoMayPublish(t *testing.T) {
	r := newRig(t)
	if status, _ := r.call("bd_x", "GET", "/_/v1/works", nil); status != 401 {
		t.Fatal(status)
	}
	if status, _ := r.begin("bd_c", "", "", map[string]string{"a.txt": "x"}); status != 403 {
		t.Fatal(status)
	}
	work, _ := r.publish(anna, "", "", map[string]string{"a.txt": "x"})
	id, link := work["id"].(string), work["url"].(string)
	run := func(args ...string) {
		t.Helper()
		if err := Command(r.srv.Store, "", args, io.Discard); err != nil {
			t.Fatal(err)
		}
	}
	run("users")
	run("list")
	run("disable", id, "钓鱼")
	if res, _ := get(t, link); res.StatusCode != 410 {
		t.Fatal(res.Status)
	}
	if res, _ := get(t, link+"a.txt"); res.StatusCode != 410 {
		t.Fatal("its files are offline too", res.Status)
	}
	if status, out := r.begin(anna, id, "", map[string]string{"a.txt": "y"}); status != 403 {
		t.Fatal("an update does not bring it back", status, out)
	}
	run("enable", id)
	run("block", "u_anna", "反复违规")
	if res, _ := get(t, link); res.StatusCode != 410 {
		t.Fatal(res.Status)
	}
	if status, _ := r.begin(anna, "", "", map[string]string{"a.txt": "y"}); status != 403 {
		t.Fatal(status)
	}
	run("unblock", "u_anna")
	if res, _ := get(t, link); res.StatusCode != 200 {
		t.Fatal(res.Status)
	}
	if err := Command(r.srv.Store, "", []string{"disable", "nothing", "x"}, io.Discard); err == nil {
		t.Fatal("a wrong number must be told")
	}

	res, err := http.PostForm(r.http.URL+"/_/report", url.Values{"work": {id}, "reason": {"假冒\x1b[2J登录页"}})
	if err != nil || res.StatusCode != 200 {
		t.Fatal(res.Status, err)
	}
	var out bytes.Buffer
	if err := Command(r.srv.Store, "https://s", []string{"reports"}, &out); err != nil || !strings.Contains(out.String(), "https://s/artifact/"+id) || strings.Contains(out.String(), "\x1b") {
		t.Fatal(out.String(), err)
	}
}

func TestAdminPage(t *testing.T) {
	r := newRig(t)
	work, _ := r.publish(anna, "", "", map[string]string{"a.txt": "xyz"})
	id := work["id"].(string)
	var no Refusal
	for _, wrong := range [][3]string{{"disable", id, " "}, {"disable", "nothing", "x"}, {"limit", "u_anna", "5"}} {
		if err := r.srv.Store.Change(wrong[0], wrong[1], wrong[2]); !errors.As(err, &no) {
			t.Fatal(wrong, err)
		}
	}
	if err := r.srv.Store.Change("disable", id, "侵权"); err != nil {
		t.Fatal(err)
	}
	out, err := r.srv.Store.Overview(r.http.URL)
	if err != nil || len(out.Users) != 1 || len(out.Works) != 1 {
		t.Fatal(out, err)
	}
	if u, w := out.Users[0], out.Works[0]; u.Used != 3 || u.Limit != 1000 || u.Works != 1 || w.Disabled != "侵权" || w.Name != "安娜" || w.URL != work["url"] {
		t.Fatal(u, w)
	}
}

func TestTheQuotaCenterHearsWhatIsUsed(t *testing.T) {
	r := newRig(t)
	work, _ := r.publish(anna, "", "", map[string]string{"a.txt": "xyz"})
	ctx := context.Background()
	r.srv.Sweep(ctx)
	if r.world.used["u_anna"] != 3 {
		t.Fatal(r.world.used)
	}
	// It is away: the last limit holds, and it is told later.
	r.world.limits["u_anna"] = 5
	r.call(anna, "GET", "/_/v1/works", nil)
	r.world.mu.Lock()
	r.world.err = errors.New("away")
	r.world.mu.Unlock()
	if status, out := r.begin(anna, "", "", map[string]string{"b.txt": "123"}); status != 413 {
		t.Fatal(status, out)
	}
	if status, _ := r.call(anna, "DELETE", "/_/v1/works/"+work["id"].(string), nil); status != 200 {
		t.Fatal(status)
	}
	if status, out := r.begin(anna, "", "", map[string]string{"b.txt": "123"}); status != 200 {
		t.Fatal(status, out)
	}
	r.srv.Sweep(ctx)
	if left, _ := r.srv.Store.Untold(); left["u_anna"] != 0 || len(left) != 1 {
		t.Fatal(left)
	}
	r.world.mu.Lock()
	r.world.err = nil
	r.world.mu.Unlock()
	r.srv.Sweep(ctx)
	r.world.mu.Lock()
	defer r.world.mu.Unlock()
	if used, told := r.world.used["u_anna"]; !told || used != 0 {
		t.Fatal(r.world.used)
	}
}

// The file the share service kept before it became part of the website.
func TestAnOlderFile(t *testing.T) {
	file := filepath.Join(t.TempDir(), "works.sqlite")
	old, _ := sql.Open("sqlite", file)
	if _, err := old.Exec(`CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL, limit_bytes INTEGER, blocked TEXT NOT NULL DEFAULT '');
		INSERT INTO users(id, name) VALUES ('u_1', '林')`); err != nil {
		t.Fatal(err)
	}
	old.Close()
	for range 2 {
		s, err := Open(file, 7)
		if err != nil {
			t.Fatal(err)
		}
		if u, err := s.Usage("u_1"); err != nil || u.Limit != 7 {
			t.Fatal(u, err)
		}
		s.Close()
	}
}

func TestPagesAndFolders(t *testing.T) {
	r := newRig(t)
	work, _ := r.publish(anna, "", "网站/首页.html", map[string]string{"网站/首页.html": "<meta charset=gbk>x", "素材/index.html": "目录"})
	link := work["url"].(string)
	res, _ := get(t, link)
	want := "/artifact/" + work["id"].(string) + "/" + url.PathEscape("网站") + "/" + url.PathEscape("首页.html")
	if res.StatusCode != 302 || res.Header.Get("Location") != want {
		t.Fatal(res.Status, res.Header.Get("Location"))
	}
	if res, _ := get(t, r.http.URL+want); res.Header.Get("Content-Type") != "text/html" {
		t.Fatal("a page that names its encoding keeps it", res.Header)
	}
	if res, _ := get(t, link+"素材"); res.StatusCode != 302 {
		t.Fatal(res.Status)
	}
	if res, body := get(t, link+"素材/"); res.StatusCode != 200 || !strings.Contains(body, "目录") {
		t.Fatal(res.Status, body)
	}
	film, _ := r.publish(anna, "", "", map[string]string{`片 "1".mp4`: "v", "a.svg": "<svg/>"})
	res, body := get(t, film["url"].(string))
	if res.StatusCode != 200 || !strings.Contains(body, "<video src=\"%e7%89%87%20%221%22.mp4\"") {
		t.Fatal(res.Status, body)
	}
	if res, _ := get(t, film["url"].(string)+"a.svg"); !strings.HasPrefix(res.Header.Get("Content-Security-Policy"), "sandbox") {
		t.Fatal("a drawing can run scripts as well")
	}
}

func TestPagesMadeForTheRootOfASite(t *testing.T) {
	r := newRig(t)
	files := map[string]string{
		"index.html": `<link href=/a.css><script src="/js/a.js?v=1"></script><img srcset="/%E5%9B%BE.png 1x, /b.png 2x"><a href="/">家</a><a href="/没有.html">x</a><img src="//cdn.test/b.png">`,
		"a.css":      `@font-face{src:url(/b.png)} a{background:url( "/图.png" )}`,
		"js/a.js":    "import('/js/b.js'); const r = 4 /js/ 2; fetch(`/图.png`); route('/js')",
		"js/b.js":    "1", "b.png": "b", "图.png": "t",
	}
	work, _ := r.publish(anna, "", "index.html", files)
	id, link := work["id"].(string), work["url"].(string)
	_, page := get(t, link)
	want := strings.NewReplacer("ID", "artifact/"+id).Replace(`<link href=/ID/a.css><script src="/ID/js/a.js?v=1"></script><img srcset="/ID/%E5%9B%BE.png 1x, /ID/b.png 2x"><a href="/ID/">家</a><a href="/没有.html">x</a><img src="//cdn.test/b.png">`)
	if !strings.HasSuffix(page, want) {
		t.Fatal(page)
	}
	if _, css := get(t, link+"a.css"); css != strings.ReplaceAll(files["a.css"], "/", "/artifact/"+id+"/") {
		t.Fatal(css)
	}
	if _, js := get(t, link+"js/a.js"); js != "import('/artifact/"+id+"/js/b.js'); const r = 4 /js/ 2; fetch(`/artifact/"+id+"/图.png`); route('/js')" {
		t.Fatal(js)
	}
	// The same page means something else once a file it names is there.
	res, _ := get(t, link)
	files["没有.html"] = "有了"
	r.publish(anna, id, "index.html", files)
	if res, body := get(t, link, "If-None-Match", res.Header.Get("ETag")); res.StatusCode != 200 || !strings.Contains(body, `"/artifact/`+id+`/没有.html"`) {
		t.Fatal(res.Status, body)
	}
	low, _ := r.publish(anna, "", "页/a.html", map[string]string{"页/a.html": `<img src="/x.png">`, "页/x.png": "1", "共用/y.png": "2"})
	if _, body := get(t, low["url"].(string)+"页/a.html"); !strings.Contains(body, `src="/artifact/`+low["id"].(string)+`/%E9%A1%B5/x.png"`) {
		t.Fatal(body)
	}
}

func TestOldLinks(t *testing.T) {
	r := newRig(t)
	work, _ := r.publish(anna, "", "index.html", map[string]string{"index.html": "x", "图/a b.png": "p"})
	id := work["id"].(string)
	if work["url"] != r.http.URL+"/artifact/"+id+"/" {
		t.Fatal(work["url"])
	}
	for from, to := range map[string]string{"/" + id: "", "/" + id + "/": "", "/" + id + "/%E5%9B%BE/a%20b.png": "%E5%9B%BE/a%20b.png"} {
		if res, _ := get(t, r.http.URL+from); res.StatusCode != 301 || res.Header.Get("Location") != "/artifact/"+id+"/"+to {
			t.Fatal(from, res.Status, res.Header.Get("Location"))
		}
	}
	for _, path := range []string{"/nothing", "/nothing/x", "/artifact", "/artifact/", "/artifact/nothing/"} {
		if res, _ := get(t, r.http.URL+path); res.StatusCode != 404 {
			t.Fatal(path, res.Status)
		}
	}
}

func TestAbandonedUploadsAreCleared(t *testing.T) {
	r := newRig(t)
	_, out := r.begin(anna, "", "", map[string]string{"a.txt": "hello"})
	r.call(anna, "PUT", strings.TrimPrefix(out["missing"].([]any)[0].(map[string]any)["url"].(string), r.http.URL), []byte("hello"))
	r.srv.Sweep(context.Background())
	if r.onDisk() != 1 {
		t.Fatal("an upload under way keeps its files")
	}
	r.srv.Store.db.Exec("UPDATE uploads SET expires_at = 1")
	r.srv.Sweep(context.Background())
	if r.onDisk() != 0 {
		t.Fatal("files nobody published stay behind")
	}
}

// A stand-in for 七牛: it keeps what the form carried and answers stat, chgm and delete.
func TestQiniu(t *testing.T) {
	r := newRig(t)
	kept, kinds := map[string]string{}, map[string]string{}
	var lock sync.Mutex
	q := &Qiniu{AccessKey: "ak", SecretKey: "sk", Bucket: "works", Client: http.DefaultClient}
	decode := func(s string) string { b, _ := base64.URLEncoding.DecodeString(s); return string(b) }
	kodo := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		lock.Lock()
		defer lock.Unlock()
		if key, found := strings.CutPrefix(req.URL.Path, "/u_"); found {
			io.WriteString(w, kept["u_"+key])
			return
		}
		if req.URL.Path == "/" {
			parts := strings.Split(req.FormValue("token"), ":")
			policy := decode(parts[2])
			if q.sign(parts[2]) != parts[0]+":"+parts[1] || !strings.Contains(policy, `"scope":"works:`+req.FormValue("key")+`"`) || !strings.Contains(policy, `"insertOnly":1`) {
				t.Error("bad token", policy)
			}
			file, head, _ := req.FormFile("file")
			data, _ := io.ReadAll(file)
			kept[req.FormValue("key")], kinds[req.FormValue("key")] = string(data), head.Header.Get("Content-Type")
			return
		}
		if !strings.HasPrefix(req.Header.Get("Authorization"), "Qiniu ak:") {
			w.WriteHeader(401)
			return
		}
		parts := strings.Split(strings.Trim(req.URL.Path, "/"), "/")
		key := strings.TrimPrefix(decode(parts[1]), "works:")
		if _, ok := kept[key]; !ok {
			w.WriteHeader(612)
			return
		}
		switch parts[0] {
		case "stat":
			json.NewEncoder(w).Encode(map[string]any{"fsize": len(kept[key]), "mimeType": kinds[key]})
		case "chgm":
			kinds[key] = decode(parts[3])
		case "delete":
			delete(kept, key)
		}
	}))
	defer kodo.Close()
	q.Up, q.RS, q.Download = kodo.URL, kodo.URL, kodo.URL
	r.srv.Files = q

	files := map[string]string{"index.html": "<p>页面</p>", "a.png": "<script>1</script>"}
	_, out := r.begin(anna, "", "index.html", files)
	finish := "/_/v1/uploads/" + out["upload"].(string) + "/finish"
	if status, _ := r.call(anna, "POST", finish, nil); status != 409 {
		t.Fatal("nothing has arrived yet", status)
	}
	for _, m := range out["missing"].([]any) {
		target := m.(map[string]any)
		var form bytes.Buffer
		w := newForm(&form, target["fields"].(map[string]any))
		for _, text := range files {
			if sum(text) == target["sha256"] {
				w.file(text, "text/html") // Not what it should be for the picture.
			}
		}
		if res, err := http.Post(target["url"].(string), w.kind(), &form); err != nil || res.StatusCode != 200 {
			t.Fatal(res, err)
		}
	}
	status, done := r.call(anna, "POST", finish, nil)
	if status != 200 {
		t.Fatal(status, done)
	}
	link := done["work"].(map[string]any)["url"].(string)
	if _, body := get(t, link); !strings.Contains(body, "页面") {
		t.Fatal(body)
	}
	res, _ := get(t, link+"a.png")
	to := res.Header.Get("Location")
	if res.StatusCode != 302 || !strings.HasPrefix(to, kodo.URL+"/u_anna/") || !strings.Contains(to, "&token=ak:") {
		t.Fatal(res.Status, to)
	}
	lock.Lock()
	for key, kind := range kinds {
		if strings.HasSuffix(key, ".png") && kind != "image/png" {
			t.Fatal("a page passed off as a picture:", kind)
		}
	}
	lock.Unlock()
	away := *q
	away.Download = "http://127.0.0.1:1"
	if _, err := away.Open(context.Background(), "u_anna/x.html"); err == nil || strings.Contains(err.Error(), "token=") {
		t.Fatal("a signed link must not get into the log:", err)
	}
	r.call(anna, "DELETE", "/_/v1/works/"+done["work"].(map[string]any)["id"].(string), nil)
	r.srv.Sweep(context.Background())
	lock.Lock()
	defer lock.Unlock()
	if len(kept) != 0 {
		t.Fatal(kept)
	}
}
