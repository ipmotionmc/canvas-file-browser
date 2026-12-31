package main

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"bohu/site/works"
)

// openWorks brings up what people publish with a link, when SHARE_ADDR says where. It gets a listener of its
// own, which the proxy gives a host of its own: see the package.
func openWorks(dataDir string, people works.People) (*works.Server, *http.Server, error) {
	addr := os.Getenv("SHARE_ADDR")
	if addr == "" {
		return nil, nil, nil
	}
	size, err := strconv.ParseInt(env("SHARE_FILE_MB", "500"), 10, 64)
	if err != nil || size < 1 {
		return nil, nil, errors.New("SHARE_FILE_MB must be a number of megabytes")
	}
	store, err := worksStore(dataDir)
	if err != nil {
		return nil, nil, err
	}
	files, err := works.StorageFromEnv(filepath.Join(dataDir, "works"))
	if err != nil {
		store.Close()
		return nil, nil, err
	}
	srv := &works.Server{Store: store, Files: files, Public: shareURL(), FileLimit: size << 20, People: people}
	log.Printf("works on http://%s as %s, files %s", addr, srv.Public, files)
	return srv, &http.Server{Addr: addr, Handler: srv.Handler(), ReadHeaderTimeout: 10 * time.Second}, nil
}

func shareURL() string { return strings.TrimRight(env("SHARE_URL", "http://127.0.0.1:8791"), "/") }

// Everyone has a gigabyte until the quota center has said otherwise.
func worksStore(dataDir string) (*works.Store, error) {
	return works.Open(filepath.Join(dataDir, "works.sqlite"), 1<<30)
}

// people answers what the works need to know of a user.
type people struct{ s *Server }

func (p people) Of(token string) (works.Account, error) {
	if !strings.HasPrefix(token, "bd_") || len(token) != 67 {
		return works.Account{}, works.ErrSignedOut
	}
	u, err := p.s.Store.DeviceUser(token)
	if err != nil {
		return works.Account{}, works.ErrSignedOut
	}
	return works.Account{ID: u.ID, Name: u.Name}, nil
}

func (p people) account(ctx context.Context, user string) (string, error) {
	u, err := p.s.Store.UserByID(user)
	if err != nil {
		return "", err
	}
	p.s.link(ctx, u)
	if u.AccountID == "" {
		return "", errors.New("no quota center account yet")
	}
	return u.AccountID, nil
}

func (p people) Space(ctx context.Context, user string) (int64, error) {
	id, err := p.account(ctx, user)
	if err != nil {
		return 0, err
	}
	acc, err := p.s.Quota.Account(ctx, id)
	switch {
	case err != nil:
		return 0, err
	case acc.Status != "active":
		return 0, works.ErrSuspended
	case acc.Wallet.Space == nil:
		return 0, errors.New("the quota center does not know of space yet")
	}
	return acc.Wallet.Space.Limit << 20, nil
}

func (p people) Used(ctx context.Context, user string, bytes int64) error {
	id, err := p.account(ctx, user)
	if err != nil {
		return err
	}
	return p.s.Quota.ReportSpace(ctx, id, bytes)
}

// space is how much of their space someone uses, for the website and the client. nil when nothing can be published.
func (s *Server) space(user string, wallet *Wallet) map[string]int64 {
	if s.Works == nil || wallet == nil || wallet.Space == nil {
		return nil
	}
	u, err := s.Works.Store.Usage(user)
	if err != nil {
		log.Printf("space %s: %v", user, err)
		return nil
	}
	// The admin page shows the limit as it was last heard of.
	if limit := wallet.Space.Limit << 20; limit != u.Limit {
		if err := s.Works.Store.Allow(user, limit); err != nil {
			log.Printf("space %s: %v", user, err)
		}
	}
	return map[string]int64{"used": u.Used, "limit": wallet.Space.Limit << 20}
}

func (s *Server) adminWorks(w http.ResponseWriter, r *http.Request) {
	if s.Works == nil {
		fail(w, 503, "unavailable", "作品分享没有开启")
		return
	}
	out, err := s.Works.Store.Overview(s.Works.Public)
	if err != nil {
		log.Printf("admin works: %v", err)
		fail(w, 500, "internal", "读取作品失败，请稍后再试")
		return
	}
	// Names repeat; the address says who it is.
	for i := range out.Users {
		out.Users[i].Email = s.Store.Email(out.Users[i].ID)
	}
	reply(w, 200, out)
}

func (s *Server) adminChangeWorks(w http.ResponseWriter, r *http.Request) {
	if s.Works == nil {
		fail(w, 503, "unavailable", "作品分享没有开启")
		return
	}
	var in struct{ Action, ID, Value string }
	if !readJSON(r, &in) {
		fail(w, 400, "invalid_request", "请求格式不正确")
		return
	}
	err := s.Works.Store.Change(in.Action, in.ID, in.Value)
	var no works.Refusal
	switch {
	case errors.As(err, &no):
		fail(w, 422, "refused", no.Error())
		return
	case err != nil:
		log.Printf("admin works %s %s: %v", in.Action, in.ID, err)
		fail(w, 500, "internal", "没有改成，请稍后再试")
		return
	}
	why, _ := json.Marshal(in.Value)
	log.Printf("admin %s: works %s %s %s", s.user(r).ID, in.Action, in.ID, why)
	reply(w, 200, map[string]bool{"ok": true})
}
