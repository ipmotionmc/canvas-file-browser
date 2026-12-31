package works

import (
	"bytes"
	"database/sql"
	_ "embed"
	"errors"
	"fmt"
	"html/template"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

//go:embed page.js
var pageJS []byte

//go:embed pages.html
var pagesHTML string
var pages = template.Must(template.New("").Parse(pagesHTML))

// A published page runs as if it came from nowhere: not from this host, so it reaches neither another work
// nor any cookie of shinghan.com. Its forms, dialogs, links and downloads go on working.
const sandbox = "sandbox allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads allow-pointer-lock allow-presentation allow-orientation-lock"

// Our own pages show files and take a report, nothing else.
const plain = "default-src 'none'; img-src * data:; media-src *; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"

func render(w http.ResponseWriter, status int, name string, data any) {
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Content-Security-Policy", plain)
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("X-Robots-Tag", "noindex, nofollow")
	h.Set("Cache-Control", "no-cache")
	w.WriteHeader(status)
	if err := pages.ExecuteTemplate(w, name, data); err != nil {
		log.Printf("render %s: %v", name, err)
	}
}

func note(w http.ResponseWriter, status int, title, text string) {
	render(w, status, "note", map[string]string{"Title": title, "Text": text})
}

// moved leads an old link, which had the work right after the host, to where the work is now.
func (s *Server) moved(w http.ResponseWriter, r *http.Request) {
	id, _, _ := strings.Cut(strings.TrimPrefix(r.URL.Path, "/"), "/")
	if _, err := s.Store.Work(id); err != nil {
		note(w, 404, "没有这个作品", "链接可能写错了，或者作者已经删除了它。")
		return
	}
	_, rest, _ := strings.Cut(strings.TrimPrefix(r.URL.EscapedPath(), "/"), "/")
	http.Redirect(w, r, place(id)+rest, http.StatusMovedPermanently)
}

func (s *Server) visit(w http.ResponseWriter, r *http.Request) {
	id, path := r.PathValue("id"), r.PathValue("path")
	work, err := s.Store.Work(id)
	if errors.Is(err, sql.ErrNoRows) {
		note(w, 404, "没有这个作品", "链接可能写错了，或者作者已经删除了它。")
		return
	}
	if err != nil {
		log.Printf("visit %s: %v", id, err)
		note(w, 500, "暂时打不开", "请稍后再试。")
		return
	}
	if work.Disabled != "" {
		note(w, 410, "这个作品已停用", "它违反了使用规则，或者正在核实举报。")
		return
	}
	if path == "" {
		if work.Entry == "" {
			s.show(w, work)
			return
		}
		// A page further down looks for its files next to itself.
		if strings.Contains(work.Entry, "/") {
			http.Redirect(w, r, place(id)+(&url.URL{Path: work.Entry}).EscapedPath(), http.StatusFound)
			return
		}
		path = work.Entry
	}
	blob, err := s.Store.File(id, strings.TrimSuffix(path, "/"))
	if errors.Is(err, sql.ErrNoRows) {
		// A folder shows its index.html, as on any web server.
		if blob, err = s.Store.File(id, strings.TrimSuffix(path, "/")+"/index.html"); err == nil && !strings.HasSuffix(path, "/") {
			http.Redirect(w, r, (&url.URL{Path: place(id) + path + "/"}).EscapedPath(), http.StatusFound)
			return
		}
	}
	if errors.Is(err, sql.ErrNoRows) {
		note(w, 404, "没有这个文件", "作品里没有这个文件。")
		return
	}
	if err != nil {
		log.Printf("visit %s: %v", id, err)
		note(w, 500, "暂时打不开", "请稍后再试。")
		return
	}
	s.send(w, r, work, blob)
}

type shownFile struct {
	Path, Kind string
	Odd        bool
}

// show lists the files of a work without a page: a film to watch, pictures to look at.
func (s *Server) show(w http.ResponseWriter, work *Work) {
	files, err := s.Store.Paths(work.ID)
	if err != nil {
		log.Printf("show %s: %v", work.ID, err)
		note(w, 500, "暂时打不开", "请稍后再试。")
		return
	}
	list := []shownFile{}
	for _, f := range files {
		ext := extension(f.Path)
		kind, _, _ := strings.Cut(mimeOf(ext), "/")
		if ext == ".heic" {
			kind = ""
		}
		list = append(list, shownFile{Path: f.Path, Kind: kind, Odd: ext == ".mov"})
	}
	render(w, 200, "files", map[string]any{"Title": work.Title, "Work": work.ID, "Files": list, "Many": len(list) > 1})
}

var opening = []*regexp.Regexp{
	regexp.MustCompile(`(?i)<head(\s[^>]*)?>`), regexp.MustCompile(`(?i)<html(\s[^>]*)?>`), regexp.MustCompile(`(?i)<!doctype[^>]*>`),
}
var charset = regexp.MustCompile(`(?i)<meta[^>]+charset`)

func (s *Server) send(w http.ResponseWriter, r *http.Request, work *Work, blob *Blob) {
	h := w.Header()
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("X-Robots-Tag", "noindex, nofollow")
	// The page has no origin of its own, so its scripts, fonts and fetches count as coming from elsewhere.
	h.Set("Access-Control-Allow-Origin", "*")
	if runs(blob.Ext) {
		h.Set("Content-Security-Policy", sandbox)
	}
	if large(blob.Ext) {
		if link := s.Files.Link(blob.Key); link != "" {
			// Shorter than the link lives, so that the browser never keeps a dead one.
			h.Set("Cache-Control", "private, max-age=600")
			http.Redirect(w, r, link, http.StatusFound)
			return
		}
	}
	// Asked for each time, answered with "not modified" mostly: an update is seen at once.
	h.Set("Cache-Control", "no-cache")
	tag := `"` + blob.SHA256[:32]
	if isPage(blob.Ext) || moves(blob) {
		tag += fmt.Sprintf("-%d.%d", rewriting, work.Version) // What follows depends on the other files too.
	}
	tag += `"`
	h.Set("ETag", tag)
	for _, known := range strings.Split(r.Header.Get("If-None-Match"), ",") {
		if strings.TrimPrefix(strings.TrimSpace(known), "W/") == tag {
			w.WriteHeader(http.StatusNotModified)
			return
		}
	}
	kind := mimeOf(blob.Ext)
	body, err := s.Files.Open(r.Context(), blob.Key)
	if err != nil {
		log.Printf("open %s: %v", blob.Key, err)
		h.Del("ETag")
		note(w, 502, "暂时打不开", "请稍后再试。")
		return
	}
	defer body.Close()
	var content io.Reader = body
	if moves(blob) {
		text, err := io.ReadAll(body)
		if err == nil {
			text, err = s.move(work, blob.Ext, text)
		}
		if err != nil {
			log.Printf("read %s: %v", blob.Key, err)
			h.Del("ETag")
			note(w, 502, "暂时打不开", "请稍后再试。")
			return
		}
		content = bytes.NewReader(text)
	}
	if !isPage(blob.Ext) {
		if strings.HasPrefix(kind, "text/") {
			kind += "; charset=utf-8"
		}
		h.Set("Content-Type", kind)
		if file, ok := content.(io.ReadSeeker); ok {
			http.ServeContent(w, r, "", time.Time{}, file)
			return
		}
		io.Copy(w, content)
		return
	}
	head, err := io.ReadAll(io.LimitReader(content, 64<<10))
	if err != nil {
		log.Printf("read %s: %v", blob.Key, err)
		h.Del("ETag")
		note(w, 502, "暂时打不开", "请稍后再试。")
		return
	}
	// A page that names its own encoding is believed.
	if !charset.Match(head) {
		kind += "; charset=utf-8"
	}
	h.Set("Content-Type", kind)
	at := 0
	for _, re := range opening {
		if found := re.FindIndex(head); found != nil {
			at = found[1]
			break
		}
	}
	if at == 0 && bytes.HasPrefix(head, []byte("\xef\xbb\xbf")) {
		at = 3
	}
	w.Write(head[:at])
	io.WriteString(w, `<script src="/_/page.js" data-work="`+template.HTMLEscapeString(work.ID)+`"></script>`)
	w.Write(head[at:])
	io.Copy(w, content)
}

// Counts changes to what is put into files on their way out, so that browsers ask for them again.
const rewriting = 2

// moves says whether addresses in a file are looked at. Larger ones are data more than code.
func moves(b *Blob) bool {
	return (isPage(b.Ext) || b.Ext == ".css" || b.Ext == ".js" || b.Ext == ".mjs" || b.Ext == ".webmanifest") && b.Size <= 8<<20
}

var rooted = regexp.MustCompile("[\"'`(=,]\\s*/([^\"'`()\\s<>?#,]+)")
var home = regexp.MustCompile(`(?i)(\shref=["'])/(["'])`)

// move turns "/assets/app.js" into "/artifact/<work>/assets/app.js". Pages are often built for the root of
// a site, which here is further up. Only what names a file of this work is touched.
func (s *Server) move(work *Work, ext string, text []byte) ([]byte, error) {
	found := rooted.FindAllSubmatchIndex(text, -1)
	if isPage(ext) {
		text = home.ReplaceAll(text, []byte("${1}"+place(work.ID)+"${2}"))
		found = rooted.FindAllSubmatchIndex(text, -1)
	}
	if len(found) == 0 {
		return text, nil
	}
	files, err := s.Store.Paths(work.ID)
	if err != nil {
		return nil, err
	}
	have := make(map[string]bool, len(files))
	for _, f := range files {
		have[f.Path] = true
	}
	// The root of a page further down is its own folder.
	below := ""
	if at := strings.LastIndex(work.Entry, "/"); at >= 0 {
		below = work.Entry[:at+1]
	}
	var out bytes.Buffer
	last := 0
	for _, m := range found {
		name, err := url.PathUnescape(string(text[m[2]:m[3]]))
		if err != nil {
			continue
		}
		folder := ""
		if below != "" && have[below+name] {
			folder = below
		} else if !have[name] {
			continue
		}
		out.Write(text[last:m[2]])
		out.WriteString(strings.TrimPrefix(place(work.ID), "/") + (&url.URL{Path: folder}).EscapedPath())
		last = m[2]
	}
	out.Write(text[last:])
	return out.Bytes(), nil
}

func (s *Server) pageScript(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
	w.Header().Set("Cache-Control", "public, max-age=3600")
	w.Write(pageJS)
}

func (s *Server) reportForm(w http.ResponseWriter, r *http.Request) {
	render(w, 200, "report", map[string]string{"Title": "举报", "Work": r.URL.Query().Get("work")})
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

func cut(text string, most int) string {
	text = strings.TrimSpace(strings.ToValidUTF8(text, ""))
	if utf8.RuneCountInString(text) > most {
		text = string([]rune(text)[:most])
	}
	return text
}

func (s *Server) report(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 32<<10)
	work, reason, contact := r.PostFormValue("work"), cut(r.PostFormValue("reason"), 1000), cut(r.PostFormValue("contact"), 100)
	if _, err := s.Store.Work(work); err != nil || reason == "" {
		note(w, 422, "没有提交成功", "请从作品页面打开举报，并写明问题。")
		return
	}
	if !s.limits.allow("report:"+clientIP(r), 10, time.Hour) {
		note(w, 429, "提交太频繁", "请稍后再试。")
		return
	}
	if err := s.Store.Report(work, reason, contact); err != nil {
		log.Printf("report: %v", err)
		note(w, 500, "没有提交成功", "请稍后再试。")
		return
	}
	log.Printf("REPORT %s", work)
	note(w, 200, "已收到", "谢谢，我们会尽快查看。")
}
