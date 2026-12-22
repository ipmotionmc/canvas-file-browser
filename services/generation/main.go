// Command generation keeps provider keys on the server and exposes image and video generation to trusted hosts.
package main

import (
	"context"
	"errors"
	"flag"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

func main() {
	path := flag.String("config", "config.yaml", "配置文件路径")
	check := flag.Bool("check", false, "只检查配置文件")
	flag.Parse()
	config, err := loadConfig(*path)
	if err != nil {
		slog.Error("配置无效", "error", err)
		os.Exit(1)
	}
	if *check {
		slog.Info("配置有效", "clients", len(config.Clients), "image", config.Image.Provider, "video", config.Video.Provider)
		return
	}
	server := &http.Server{Addr: config.Listen, Handler: newService(config).handler(), ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 2 * time.Minute}
	stop, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	drained := make(chan struct{})
	go func() {
		defer close(drained)
		<-stop.Done()
		// Paid submissions in progress get time to return their task ID.
		deadline, done := context.WithTimeout(context.Background(), 8*time.Minute)
		defer done()
		server.Shutdown(deadline)
	}()
	slog.Info("生成服务已启动", "listen", config.Listen, "image", config.Image.Provider, "video", config.Video.Provider)
	if err := server.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		slog.Error("服务退出", "error", err)
		os.Exit(1)
	}
	<-drained
}
