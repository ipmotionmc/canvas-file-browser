package works

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

type Server struct {
	Store     *Store
	Files     Storage
	Public    string // where this service is reached, e.g. https://share.shinghan.com
	FileLimit int64
	People    People
	limits    limiter
}

// place is where a work is opened, on this host.
func place(id string) string { return "/artifact/" + id + "/" }

// Works are under /artifact/, everything of the service itself under /_/.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /_/healthz", func(w http.ResponseWriter, r *http.Request) { reply(w, 200, map[string]bool{"ok": true}) })
	mux.HandleFunc("GET /_/v1/works", s.signedIn(s.listWorks))
	mux.HandleFunc("DELETE /_/v1/works/{id}", s.signedIn(s.deleteWork))
	mux.HandleFunc("POST /_/v1/uploads", s.signedIn(s.beginUpload))
	mux.HandleFunc("PUT /_/v1/uploads/{id}/files/{sha}", s.signedIn(s.receive))
	mux.HandleFunc("POST /_/v1/uploads/{id}/finish", s.signedIn(s.finishUpload))
	mux.HandleFunc("DELETE /_/v1/uploads/{id}", s.signedIn(s.cancelUpload))
	mux.HandleFunc("GET /_/page.js", s.pageScript)
	mux.HandleFunc("GET /_/report", s.reportForm)
	mux.HandleFunc("POST /_/report", s.report)
	mux.HandleFunc("GET /robots.txt", func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, "User-agent: *\nDisallow: /\n") })
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "https://www.shinghan.com/canvas/", http.StatusFound)
	})
	mux.HandleFunc("GET /artifact/{id}", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, place(r.PathValue("id")), http.StatusFound)
	})
	mux.HandleFunc("GET /artifact/{id}/{path...}", s.visit)
	// Links from before works had an address of their own kind.
	mux.HandleFunc("GET /{id}", s.moved)
	mux.HandleFunc("GET /{id}/{path...}", s.moved)
	return mux
}

func reply(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}
func fail(w http.ResponseWriter, status int, code, msg string) {
	reply(w, status, map[string]any{"error": map[string]string{"code": code, "message": msg}})
}
func broken(w http.ResponseWriter, what string, err error) {
	log.Printf("%s: %v", what, err)
	fail(w, 500, "internal", "分享服务暂时不可用，请稍后再试")
}

type handler func(http.ResponseWriter, *http.Request, Account)

func (s *Server) signedIn(next handler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		token, _ := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		account, err := s.People.Of(strings.TrimSpace(token))
		if errors.Is(err, ErrSignedOut) {
			fail(w, 401, "unauthorized", "请在客户端重新登录唐伯虎账号")
			return
		}
		if err != nil {
			broken(w, "account", err)
			return
		}
		blocked, err := s.Store.Seen(account.ID, account.Name)
		if err != nil {
			broken(w, "seen "+account.ID, err)
			return
		}
		// Someone who may not publish any more can still see and delete what is there.
		if blocked != "" && r.Method != http.MethodGet && r.Method != http.MethodDelete {
			refuse(w, blocked)
			return
		}
		next(w, r, account)
		log.Printf("%s %s %s %s", r.Method, r.URL.Path, account.ID, time.Since(start).Round(time.Millisecond))
	}
}

func refuse(w http.ResponseWriter, why string) {
	fail(w, 403, "blocked", "这个账号不能发布作品："+why+"。如有疑问请联系我们")
}

// space asks the quota center how much a person may publish. Without an answer the last one holds, so
// that people can go on publishing.
func (s *Server) space(ctx context.Context, user string) error {
	limit, err := s.People.Space(ctx, user)
	if err == nil {
		return s.Store.Allow(user, limit)
	}
	if errors.Is(err, ErrSuspended) {
		return err
	}
	log.Printf("space of %s: %v", user, err)
	return nil
}

func size(n int64) string {
	if n < 1<<20 {
		return fmt.Sprintf("%d KB", (n+1023)>>10)
	}
	if n < 1<<30 {
		return fmt.Sprintf("%.1f MB", float64(n)/(1<<20))
	}
	return fmt.Sprintf("%.2f GB", float64(n)/(1<<30))
}

func (s *Server) shown(w *Work) *Work {
	w.URL = s.Public + place(w.ID)
	return w
}

func (s *Server) usage(user string) (Usage, error) {
	u, err := s.Store.Usage(user)
	u.FileLimit = s.FileLimit
	return u, err
}

func (s *Server) listWorks(w http.ResponseWriter, r *http.Request, a Account) {
	if err := s.space(r.Context(), a.ID); err != nil && !errors.Is(err, ErrSuspended) {
		broken(w, "space", err)
		return
	}
	works, err := s.Store.Works(a.ID)
	if err != nil {
		broken(w, "works", err)
		return
	}
	for _, work := range works {
		s.shown(work)
	}
	usage, err := s.usage(a.ID)
	if err != nil {
		broken(w, "usage", err)
		return
	}
	reply(w, 200, map[string]any{"works": works, "usage": usage})
}

func (s *Server) deleteWork(w http.ResponseWriter, r *http.Request, a Account) {
	found, err := s.Store.Delete(a.ID, r.PathValue("id"))
	if err != nil {
		broken(w, "delete", err)
		return
	}
	if !found {
		fail(w, 404, "not_found", "没有这个作品，可能已经删除")
		return
	}
	go s.Sweep(context.Background())
	usage, err := s.usage(a.ID)
	if err != nil {
		broken(w, "usage", err)
		return
	}
	reply(w, 200, map[string]any{"usage": usage})
}

const mostFiles = 2000

var shaRe = regexp.MustCompile(`^[0-9a-f]{64}$`)

// goodPath accepts what stays inside a work and can be written in an address.
func goodPath(p string) bool {
	if p == "" || len(p) > 500 || !utf8.ValidString(p) || strings.ContainsAny(p, "\\\x00") {
		return false
	}
	for _, part := range strings.Split(p, "/") {
		if part == "" || strings.HasPrefix(part, ".") {
			return false
		}
	}
	return true
}

func (s *Server) beginUpload(w http.ResponseWriter, r *http.Request, a Account) {
	var in struct {
		Work  string `json:"work"`
		Title string `json:"title"`
		Entry string `json:"entry"`
		Files []File `json:"files"`
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 4<<20))
	if err != nil || json.Unmarshal(data, &in) != nil {
		fail(w, 400, "invalid_request", "请求格式不正确")
		return
	}
	if !s.limits.allow("begin:"+a.ID, 120, time.Hour) {
		fail(w, 429, "too_many_requests", "发布太频繁，请稍后再试")
		return
	}
	if err := s.space(r.Context(), a.ID); errors.Is(err, ErrSuspended) {
		refuse(w, "账户已暂停使用")
		return
	} else if err != nil {
		broken(w, "space", err)
		return
	}
	in.Title = strings.TrimSpace(in.Title)
	// An update without a title keeps the one it had.
	if in.Title == "" && in.Work == "" || utf8.RuneCountInString(in.Title) > 100 {
		fail(w, 422, "invalid_title", "标题需要 1 到 100 个字")
		return
	}
	if len(in.Files) == 0 || len(in.Files) > mostFiles {
		fail(w, 422, "too_many_files", fmt.Sprintf("一个作品需要 1 到 %d 个文件", mostFiles))
		return
	}
	paths, entry := map[string]bool{}, in.Entry == ""
	sizes := map[string]int64{}
	for _, f := range in.Files {
		known, seen := sizes[f.SHA256]
		if !goodPath(f.Path) || paths[f.Path] || !shaRe.MatchString(f.SHA256) || f.Size < 0 || seen && known != f.Size {
			fail(w, 422, "invalid_file", "这个文件不能发布："+f.Path)
			return
		}
		if f.Size > s.FileLimit {
			fail(w, 413, "file_too_large", fmt.Sprintf("「%s」有 %s，单个文件不能超过 %s", f.Path, size(f.Size), size(s.FileLimit)))
			return
		}
		paths[f.Path], sizes[f.SHA256] = true, f.Size
		entry = entry || f.Path == in.Entry && isPage(extension(f.Path))
	}
	if !entry {
		fail(w, 422, "invalid_entry", "打开作品时显示的网页不在这些文件里")
		return
	}
	up := &Upload{UserID: a.ID, WorkID: in.Work, Title: in.Title, Entry: in.Entry}
	missing, err := s.Store.Begin(up, in.Files)
	if s.refused(w, a, up, err) {
		return
	}
	targets := []Target{}
	for _, b := range missing {
		targets = append(targets, s.Files.Target(b, s.Public+"/_/v1/uploads/"+up.ID+"/files/"+b.SHA256+b.Ext))
	}
	reply(w, 200, map[string]any{"upload": up.ID, "missing": targets})
}

// refused answers why a publication cannot go on. It is false when it can.
func (s *Server) refused(w http.ResponseWriter, a Account, up *Upload, err error) bool {
	switch {
	case err == nil:
		return false
	case errors.Is(err, errFull):
		u, _ := s.usage(a.ID)
		reply(w, 413, map[string]any{"error": map[string]any{"code": "quota_exceeded",
			"message": fmt.Sprintf("云盘空间不够：这个作品有 %s，已用 %s，一共 %s。可以在「我的作品」里删除旧作品腾出空间", size(up.Bytes), size(u.Used), size(u.Limit))}, "usage": u})
	case errors.Is(err, errDisabled):
		fail(w, 403, "disabled", "这个作品已被停用，不能更新。如有疑问请联系我们")
	case errors.Is(err, sql.ErrNoRows):
		fail(w, 404, "not_found", "要更新的作品不存在，可能已经删除")
	default:
		broken(w, "publish", err)
	}
	return true
}

func (s *Server) upload(w http.ResponseWriter, r *http.Request, a Account) *Upload {
	up, err := s.Store.Upload(a.ID, r.PathValue("id"))
	if errors.Is(err, sql.ErrNoRows) {
		fail(w, 404, "upload_expired", "这次发布已过期，请重新发布")
		return nil
	}
	if err != nil {
		broken(w, "upload", err)
		return nil
	}
	return up
}

// receive takes one file when they are kept on this machine. 七牛 gets them from the client itself.
func (s *Server) receive(w http.ResponseWriter, r *http.Request, a Account) {
	disk, ok := s.Files.(Disk)
	up := (*Upload)(nil)
	if ok {
		if up = s.upload(w, r, a); up == nil {
			return
		}
	} else {
		fail(w, 404, "not_found", "没有这个接口")
		return
	}
	pending, err := s.Store.Pending(up.ID)
	if err != nil {
		broken(w, "pending", err)
		return
	}
	var blob *Blob
	for i := range pending {
		if pending[i].SHA256+pending[i].Ext == r.PathValue("sha") {
			blob = &pending[i]
		}
	}
	if blob == nil {
		reply(w, 200, map[string]bool{"ok": true}) // Sent before, by this upload or another.
		return
	}
	target := disk.path(blob.Key)
	if err := os.MkdirAll(filepath.Dir(target), 0o700); err != nil {
		broken(w, "receive", err)
		return
	}
	tmp, err := os.CreateTemp(filepath.Dir(target), ".incoming-*")
	if err != nil {
		broken(w, "receive", err)
		return
	}
	defer os.Remove(tmp.Name())
	hash := sha256.New()
	n, err := io.Copy(io.MultiWriter(tmp, hash), io.LimitReader(r.Body, blob.Size+1))
	if closed := tmp.Close(); err == nil {
		err = closed
	}
	if err != nil || n != blob.Size || hex.EncodeToString(hash.Sum(nil)) != blob.SHA256 {
		fail(w, 422, "incomplete", "文件没有传完整，请重新发布")
		return
	}
	if err := os.Rename(tmp.Name(), target); err == nil {
		err = s.Store.Stored(blob.Key)
	}
	if err != nil {
		broken(w, "receive", err)
		return
	}
	reply(w, 200, map[string]bool{"ok": true})
}

func (s *Server) finishUpload(w http.ResponseWriter, r *http.Request, a Account) {
	up := s.upload(w, r, a)
	if up == nil {
		return
	}
	if up.Done == "" {
		pending, err := s.Store.Pending(up.ID)
		if err != nil {
			broken(w, "pending", err)
			return
		}
		if err := s.arrived(r.Context(), pending); errors.Is(err, errMissing) {
			fail(w, 409, "incomplete", "还有文件没有传完整，请重新发布")
			return
		} else if err != nil {
			log.Printf("check: %v", err)
			fail(w, 502, "upstream", "暂时无法核对上传的文件，请稍后再试")
			return
		}
	}
	id, err := s.Store.Finish(up)
	if s.refused(w, a, up, err) {
		return
	}
	go s.Sweep(context.Background())
	work, err := s.Store.Work(id)
	if err != nil {
		broken(w, "work", err)
		return
	}
	usage, err := s.usage(a.ID)
	if err != nil {
		broken(w, "usage", err)
		return
	}
	reply(w, 200, map[string]any{"work": s.shown(work), "usage": usage})
}

// arrived checks the files with the storage, several at a time: a page can have hundreds.
func (s *Server) arrived(ctx context.Context, blobs []Blob) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	slots, results := make(chan struct{}, 8), make(chan error, len(blobs))
	for _, b := range blobs {
		go func() {
			slots <- struct{}{}
			defer func() { <-slots }()
			err := s.Files.Check(ctx, b)
			if err == nil {
				err = s.Store.Stored(b.Key)
			}
			results <- err
		}()
	}
	var worst error
	for range blobs {
		if err := <-results; err != nil && worst == nil {
			worst = err
			cancel()
		}
	}
	return worst
}

func (s *Server) cancelUpload(w http.ResponseWriter, r *http.Request, a Account) {
	if err := s.Store.Cancel(a.ID, r.PathValue("id")); err != nil {
		broken(w, "cancel", err)
		return
	}
	go s.Sweep(context.Background())
	reply(w, 200, map[string]bool{"ok": true})
}

// Sweep deletes the files nothing refers to and tells the quota center how much space people use. What
// fails is tried again later.
func (s *Server) Sweep(ctx context.Context) {
	s.tell(ctx)
	keys, err := s.Store.Unused()
	if err != nil {
		log.Printf("sweep: %v", err)
		return
	}
	for _, key := range keys {
		if err := s.Files.Delete(ctx, key); err != nil {
			log.Printf("delete %s: %v", key, err)
			return
		}
		if err := s.Store.Gone(key); err != nil {
			log.Printf("sweep: %v", err)
			return
		}
	}
}

func (s *Server) tell(ctx context.Context) {
	people, err := s.Store.Untold()
	if err != nil {
		log.Printf("tell: %v", err)
		return
	}
	for user, used := range people {
		if err := s.People.Used(ctx, user, used); err != nil {
			log.Printf("tell the quota center about %s: %v", user, err)
			continue
		}
		if err := s.Store.Told(user, used); err != nil {
			log.Printf("tell: %v", err)
		}
	}
}
