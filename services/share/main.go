// Command share publishes what people made in 唐伯虎: a page, a film or some pictures get a link that any
// browser opens. The desktop client uploads with its device token; everything else here is public.
//
// It runs on a host of its own (share.shinghan.com). A published page runs scripts its author wrote, so it
// must never share an origin with the website, whose cookies sign people in.
package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"
)

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func megabytes(key string, def int64) int64 {
	raw := os.Getenv(key)
	if raw == "" {
		return def << 20
	}
	n, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || n < 1 {
		log.Fatalf("%s must be a number of megabytes", key)
	}
	return n << 20
}

func main() {
	dataDir := env("DATA_DIR", "data")
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		log.Fatal(err)
	}
	store, err := openStore(filepath.Join(dataDir, "share.sqlite"))
	if err != nil {
		log.Fatal(err)
	}
	store.Limit = megabytes("LIMIT_MB", 1024)
	public := strings.TrimRight(env("PUBLIC_URL", "http://127.0.0.1:8791"), "/")
	if len(os.Args) > 1 {
		if err := admin(store, public, os.Args[1:], os.Stdout); err != nil {
			log.Fatal(err)
		}
		return
	}
	files, err := storageFromEnv(filepath.Join(dataDir, "files"))
	if err != nil {
		log.Fatal(err)
	}
	token := os.Getenv("ADMIN_TOKEN")
	if token != "" && len(token) < 32 {
		log.Fatal("ADMIN_TOKEN must be at least 32 characters")
	}
	srv := &Server{
		AdminToken: token,
		Store:      store, Files: files, Public: public,
		FileLimit: megabytes("FILE_MB", 500),
		Accounts:  &Accounts{Base: strings.TrimRight(env("SITE_URL", "http://127.0.0.1:8781/canvas/api"), "/")},
	}
	addr := env("ADDR", "127.0.0.1:8791")
	h := &http.Server{Addr: addr, Handler: srv.Handler(), ReadHeaderTimeout: 10 * time.Second}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go func() {
		<-ctx.Done()
		c, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		h.Shutdown(c)
	}()
	go func() {
		for {
			srv.sweep(ctx)
			select {
			case <-ctx.Done():
				return
			case <-time.After(10 * time.Minute):
			}
		}
	}()
	log.Printf("share on http://%s as %s, files %s", addr, public, files)
	if err := h.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}
