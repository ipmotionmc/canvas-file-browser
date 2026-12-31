// Command site is the 唐伯虎 website's backend: sign-up, sign-in and the
// personal center. Balances and gifts come from the quota center, which it
// calls as the website app; the browser only talks to this service.
package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"bohu/site/stats"
)

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func main() {
	dataDir := env("DATA_DIR", "data")
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		log.Fatal(err)
	}
	if len(os.Args) > 1 {
		if err := command(dataDir, os.Args[1:]); err != nil {
			log.Fatal(err)
		}
		return
	}
	secret := os.Getenv("QC_APP_SECRET")
	if file := os.Getenv("QC_APP_SECRET_FILE"); secret == "" && file != "" {
		raw, err := os.ReadFile(file)
		if err != nil {
			log.Fatalf("QC_APP_SECRET_FILE: %v", err)
		}
		secret = strings.TrimSpace(string(raw))
	}
	if secret == "" {
		log.Fatal("set QC_APP_SECRET or QC_APP_SECRET_FILE: the website app's secret from the quota center")
	}
	service := os.Getenv("MEDIA_SERVICE_TOKEN")
	if file := os.Getenv("MEDIA_SERVICE_TOKEN_FILE"); service == "" && file != "" {
		raw, err := os.ReadFile(file)
		if err != nil {
			log.Fatalf("MEDIA_SERVICE_TOKEN_FILE: %v", err)
		}
		service = strings.TrimSpace(string(raw))
	}
	if service != "" && len(service) < 32 {
		log.Fatal("MEDIA_SERVICE_TOKEN must be at least 32 characters")
	}
	store, err := openStore(filepath.Join(dataDir, "site.sqlite"))
	if err != nil {
		log.Fatal(err)
	}
	counts, err := stats.Open(filepath.Join(dataDir, "stats.sqlite"))
	if err != nil {
		log.Printf("statistics are off: %v", err)
		counts = nil
	}
	srv := &Server{
		Store:        store,
		Stats:        counts,
		Quota:        &Quota{Base: strings.TrimRight(env("QC_URL", "http://127.0.0.1:28787"), "/"), Secret: secret, Client: &http.Client{}},
		Prefix:       strings.TrimRight(env("PREFIX", "/canvas/api"), "/"),
		CookiePath:   env("COOKIE_PATH", "/canvas/"),
		SecureCookie: env("SECURE_COOKIES", "1") == "1",
		ServiceToken: service,
	}
	addr := env("ADDR", "127.0.0.1:8781")
	h := &http.Server{Addr: addr, Handler: srv.Handler(), ReadHeaderTimeout: 10 * time.Second}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	published, shared, err := openWorks(dataDir, people{srv})
	if err != nil {
		// Signing in and paying go on without it.
		log.Printf("works are off: %v", err)
	}
	if published != nil {
		srv.Works = published
		go func() {
			if err := shared.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
				log.Printf("works are off: %v", err)
			}
		}()
		go func() {
			for {
				published.Sweep(ctx)
				select {
				case <-ctx.Done():
					return
				case <-time.After(10 * time.Minute):
				}
			}
		}()
	}
	if counts != nil {
		go func() {
			tick := time.NewTicker(6 * time.Hour)
			defer tick.Stop()
			for {
				if err := counts.Clean(ctx); err != nil && ctx.Err() == nil {
					log.Printf("clean statistics: %v", err)
				}
				select {
				case <-ctx.Done():
					return
				case <-tick.C:
				}
			}
		}()
	}
	go func() {
		<-ctx.Done()
		c, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if shared != nil {
			shared.Shutdown(c)
		}
		h.Shutdown(c)
	}()
	log.Printf("site backend on http://%s%s (quota center %s)", addr, srv.Prefix, srv.Quota.Base)
	if err := h.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}
