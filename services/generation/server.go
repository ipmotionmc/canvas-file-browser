package main

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"log/slog"
	"mime/multipart"
	"net/http"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

type service struct {
	config       *Config
	http         *http.Client
	bucket       bucket
	assets       *assetCache
	slots        chan struct{}
	pollInterval time.Duration
	mu           sync.Mutex
	day          string
	used         map[string]int
	linked       map[string][]string
	site         site
	ledger       *ledger
}

func newService(c *Config) *service {
	// A redirect could forward the key or a paid request somewhere else.
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	return &service{config: c, http: client, bucket: bucket{config: c.Storage, client: client}, assets: newAssetCache(c.AssetCache),
		slots: make(chan struct{}, c.Limits.Concurrent), pollInterval: 2 * time.Second, used: map[string]int{}, linked: map[string][]string{},
		site: site{accounts: c.Accounts, client: &http.Client{}}, ledger: newLedger(c.Accounts.Ledger)}
}

func (s *service) gateway(provider string) gateway {
	g := gateway{client: s.http, origin: routes[provider].origin, key: s.config.Keys[provider]}
	if origin := s.config.Origins[provider]; origin != "" {
		g.origin = origin
	}
	switch provider {
	case "pixverse":
		g.headers = pixverseHeaders
	case "aliyun":
		g.headers = aliyunHeaders
	}
	return g
}

type reference struct {
	kind, mime string
	size       int64
	open       func() (multipart.File, error)
}

var extensions = map[string]string{
	"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp",
	"video/mp4": ".mp4", "video/quicktime": ".mov", "video/webm": ".webm",
	"audio/mpeg": ".mp3", "audio/wav": ".wav", "audio/mp4": ".m4a",
}

func checkPrompt(prompt string) *Failure {
	if strings.TrimSpace(prompt) == "" || utf8.RuneCountInString(prompt) > 32000 {
		return invalid("提示词为空或过长")
	}
	return nil
}

func reply(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(value)
}
func refuse(w http.ResponseWriter, bad *Failure) { reply(w, bad.status, map[string]any{"error": bad}) }

func (s *service) client(r *http.Request) *Client {
	token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	given := sha256.Sum256([]byte(token))
	var found *Client
	for i := range s.config.Clients {
		want := sha256.Sum256([]byte(s.config.Clients[i].Token))
		if subtle.ConstantTimeCompare(given[:], want[:]) == 1 {
			found = &s.config.Clients[i]
		}
	}
	if !ok {
		return nil
	}
	// A signed-in user's device token from the desktop client: they pay with their media credits.
	if found == nil && s.config.Accounts.on() && strings.HasPrefix(token, "bd_") && len(token) == 67 {
		return &Client{Name: "account", device: token}
	}
	return found
}

// Counted before submission. A failed request still uses its allowance, since it may have been billed.
func (s *service) spend(client *Client, kind string, limit int) *Failure {
	if limit <= 0 {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if day := time.Now().Format(time.DateOnly); day != s.day {
		s.day, s.used = day, map[string]int{}
	}
	key := client.Name + ":" + kind
	if s.used[key] >= limit {
		return &Failure{Kind: "failed", Message: "今日生成额度已用完", status: 403}
	}
	s.used[key]++
	return nil
}

// A generation request is multipart: one JSON field named request, then ordered reference files.
func (s *service) read(w http.ResponseWriter, r *http.Request, request checked) ([]reference, *Failure) {
	r.Body = http.MaxBytesReader(w, r.Body, 512<<20)
	if err := r.ParseMultipartForm(8 << 20); err != nil {
		return nil, invalid("请求格式无效或素材过大")
	}
	decoder := json.NewDecoder(strings.NewReader(r.FormValue("request")))
	decoder.DisallowUnknownFields()
	if decoder.Decode(request) != nil {
		return nil, invalid("生成参数格式无效，请检查服务与客户端版本")
	}
	var refs []reference
	for _, header := range r.MultipartForm.File["reference"] {
		mime := header.Header.Get("Content-Type")
		kind, _, _ := strings.Cut(mime, "/")
		if extensions[mime] == "" || header.Size == 0 {
			return nil, invalid("参考素材格式不受支持")
		}
		refs = append(refs, reference{kind, mime, header.Size, header.Open})
	}
	return refs, request.check(s, refs)
}

func (s *service) generate(kind string, run func(http.ResponseWriter, *http.Request, *Client) (int, *Failure)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		client := s.client(r)
		if client == nil {
			refuse(w, &Failure{Kind: "failed", Message: "生成服务访问令牌无效", status: 401})
			return
		}
		select {
		case s.slots <- struct{}{}:
			defer func() { <-s.slots }()
		default:
			refuse(w, &Failure{Kind: "limited", Message: "生成服务繁忙", RetryAfterMs: 15000, status: 429})
			return
		}
		started := time.Now()
		refs, bad := run(w, r, client)
		if r.MultipartForm != nil {
			r.MultipartForm.RemoveAll()
		}
		outcome := "ok"
		if bad != nil {
			outcome = bad.Message
		}
		// Never log prompts, tokens or links.
		slog.Info("generation", "client", client.Name, "kind", kind, "references", refs, "seconds", int(time.Since(started).Seconds()), "result", outcome)
	}
}

type checked interface {
	check(*service, []reference) *Failure
}

// run reads and checks a request, spends the caller's allowance or holds a
// signed-in user's media credits, and streams the generation.
func (s *service) run(w http.ResponseWriter, r *http.Request, client *Client, kind string, limit int, request checked, generate func([]reference, func(string)) (any, *Failure)) (int, *Failure) {
	refs, bad := s.read(w, r, request)
	if bad == nil {
		bad = s.spend(client, kind, limit)
	}
	var held *charge
	if bad == nil && client.device != "" {
		b := request.(billed).bill()
		held, bad = s.hold(r.Context(), client.device, b, map[string]string{"image": "生图", "video": "生视频", "audio": "生成音频", "transcript": "语音转文字"}[kind]+" · "+b.model.Label)
	}
	return len(refs), stream(w, bad, func(progress func(string)) (any, *Failure) {
		value, bad := generate(refs, progress)
		if held != nil {
			if task, ok := value.(map[string]string); ok && bad == nil && kind == "video" {
				// A video is charged when it is fetched and done.
				s.ledger.put(task["id"], held)
			} else if work, ok := value.(metered); ok && bad == nil {
				// A track is charged for the minutes it runs, a recording for the minutes spoken.
				s.end(held, true, work.used(held), "")
			} else {
				s.finish(held, bad)
			}
		}
		return value, bad
	})
}

var heartbeat = 15 * time.Second

// stream answers with JSON lines: any number of {"phase"}, then one result or {"error"}. Generation
// can take minutes, so blank lines keep reverse proxies from closing a quiet, already billed request.
func stream(w http.ResponseWriter, bad *Failure, run func(progress func(string)) (any, *Failure)) *Failure {
	if bad != nil {
		refuse(w, bad)
		return bad
	}
	w.Header().Set("Content-Type", "application/x-ndjson")
	w.Header().Set("X-Accel-Buffering", "no")
	var mu sync.Mutex
	line := func(value any) {
		mu.Lock()
		defer mu.Unlock()
		if value == nil {
			w.Write([]byte("\n"))
		} else {
			json.NewEncoder(w).Encode(value)
		}
		http.NewResponseController(w).Flush()
	}
	done, stopped := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(stopped)
		tick := time.NewTicker(heartbeat)
		defer tick.Stop()
		for {
			select {
			case <-tick.C:
				line(nil)
			case <-done:
				return
			}
		}
	}()
	line(nil)
	value, bad := run(func(phase string) { line(map[string]string{"phase": phase}) })
	close(done)
	<-stopped
	if bad != nil {
		value = map[string]any{"error": bad}
	}
	line(value)
	return bad
}

func (s *service) handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { reply(w, 200, map[string]bool{"ok": true}) })
	mux.HandleFunc("GET /v1/capabilities", func(w http.ResponseWriter, r *http.Request) {
		if s.client(r) == nil {
			refuse(w, &Failure{Kind: "failed", Message: "生成服务访问令牌无效", status: 401})
			return
		}
		video := s.enabled("video")
		caps := map[string]any{"image": s.enabled("image"), "video": video, "audio": s.enabled("audio"),
			"transcript": s.config.provider(transcriber) != "",
			"references": video && s.config.Storage.ready(), "models": s.offered(),
			// The client may mark the references it mentions and leave naming them to each model (prompt.go).
			"prompts": "template"}
		if s.config.Accounts.on() {
			// In media credits: per picture by size, per second of video by resolution, per minute of audio or of speech to write down.
			prices := map[string]map[string]int64{}
			ids := s.offered()
			if s.config.provider(transcriber) != "" {
				ids = append(ids, transcriber.ID)
			}
			for _, id := range ids {
				if p := s.config.Prices[id]; len(p) > 0 {
					prices[id] = p
				}
			}
			caps["prices"] = prices
		}
		if standard, bad := s.find("video", ""); bad == nil && s.config.provider(standard) != "novita" {
			// The gateway checks total video pixels. Newer models state their own range in the catalog.
			caps["referenceVideo"] = map[string]int{"minPixels": 407696, "maxPixels": 8295044}
		}
		reply(w, 200, caps)
	})
	mux.HandleFunc("POST /v1/images", s.generate("image", func(w http.ResponseWriter, r *http.Request, client *Client) (int, *Failure) {
		var request imageRequest
		return s.run(w, r, client, "image", client.DailyImages, &request, func(refs []reference, _ func(string)) (any, *Failure) {
			return s.image(r.Context(), request, refs)
		})
	}))
	mux.HandleFunc("POST /v1/videos", s.generate("video", func(w http.ResponseWriter, r *http.Request, client *Client) (int, *Failure) {
		var request videoRequest
		return s.run(w, r, client, "video", client.DailyVideos, &request, func(refs []reference, progress func(string)) (any, *Failure) {
			return s.video(r.Context(), request, refs, progress)
		})
	}))
	mux.HandleFunc("POST /v1/audio", s.generate("audio", func(w http.ResponseWriter, r *http.Request, client *Client) (int, *Failure) {
		var request audioRequest
		return s.run(w, r, client, "audio", client.DailyAudio, &request, func(refs []reference, progress func(string)) (any, *Failure) {
			return s.audio(r.Context(), request, refs, progress)
		})
	}))
	mux.HandleFunc("POST /v1/transcripts", s.generate("transcript", func(w http.ResponseWriter, r *http.Request, client *Client) (int, *Failure) {
		request := transcriptRequest{account: client.device != ""}
		return s.run(w, r, client, "transcript", client.DailyTranscripts, &request, func(refs []reference, progress func(string)) (any, *Failure) {
			return s.transcript(r.Context(), request, refs, progress)
		})
	}))
	mux.HandleFunc("GET /v1/videos/{id}", func(w http.ResponseWriter, r *http.Request) {
		client := s.client(r)
		if client == nil {
			refuse(w, &Failure{Kind: "failed", Message: "生成服务访问令牌无效", status: 401})
			return
		}
		id := r.PathValue("id")
		held := s.ledger.get(id)
		// A signed-in user follows only the tasks they paid for.
		if client.device != "" && (held == nil || !s.owns(r.Context(), client.device, held)) {
			refuse(w, &Failure{Kind: "failed", Message: "找不到这个视频任务", status: 404})
			return
		}
		state, bad := s.poll(r.Context(), id)
		if bad != nil {
			refuse(w, bad)
			return
		}
		if held != nil && state.State != "running" {
			if c := s.ledger.take(id); c != nil {
				if state.State == "succeeded" {
					var amount *int64
					if state.seconds > 0 && c.Rate > 0 {
						n := min(c.Held, c.Rate*int64(state.seconds))
						amount = &n
					}
					s.end(c, true, amount, "")
				} else {
					s.end(c, false, nil, "视频生成失败："+state.Reason)
				}
			}
		}
		reply(w, 200, state)
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		mux.ServeHTTP(w, r)
	})
}
