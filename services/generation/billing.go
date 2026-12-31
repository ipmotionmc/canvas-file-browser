package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// Signed-in 唐伯虎 users pay with their own media credits. The client sends
// the user's device token instead of a service token; this service holds
// the job's price through the website backend before calling a provider,
// settles it when the job is done and releases it when the job failed.
// Media credits are kept apart from the language model tokens.

// Accounts is where signed-in users' media credits are charged.
type Accounts struct {
	// URL is the website backend's API, e.g. http://127.0.0.1:8781/canvas/api.
	URL string `yaml:"url"`
	// Token is this service's token at the website backend, at least 32 characters.
	Token string `yaml:"token"`
	// Ledger keeps which video task holds which charge across restarts. Empty keeps it in memory.
	Ledger string `yaml:"ledger"`
}

func (a Accounts) on() bool { return a.URL != "" }

// Prices are in media credits, per model ID: a picture by its size, a second
// of video by its resolution, and a minute of audio under "text", or "video"
// when a reference video is attached.
type Prices map[string]map[string]int64

// bill is what a request is charged for.
type bill struct {
	kind    string
	model   model
	size    string // image size or video resolution
	seconds int    // video length, -1 lets the model decide; or a recording's
}

type billed interface{ bill() bill }

// A model with quality tiers prices each size per tier, e.g. "2K/medium".
func (r *imageRequest) bill() bill {
	size := r.ImageSize
	if r.Quality != "" {
		size += "/" + r.Quality
	}
	return bill{kind: "image", model: r.model, size: size}
}
func (r *videoRequest) bill() bill {
	b := bill{kind: "video", model: r.model, size: r.Resolution, seconds: r.DurationSeconds}
	// PixVerse charges reference clips' length too. It is known when done, so the most they may add is held.
	if r.model.API == "pixverse" && r.withClips && b.seconds > 0 {
		b.seconds += r.model.ClipSeconds
	}
	return b
}
func (r *audioRequest) bill() bill {
	if r.withVideo {
		return bill{kind: "audio", model: r.model, size: "video"}
	}
	return bill{kind: "audio", model: r.model, size: "text"}
}

// rate is the model's price per picture, per second of video or per minute of audio.
func (c *Config) rate(b bill) (int64, bool) {
	n, ok := c.Prices[b.model.ID][b.size]
	return n, ok && n >= 0
}

// price is what to hold for a request: a video of unknown length is held at its longest.
func (c *Config) price(b bill) (int64, *Failure) {
	rate, ok := c.rate(b)
	if !ok {
		return 0, invalid(b.model.Label + " 的这个规格还没有定价，暂时不能用唐伯虎账号生成")
	}
	if b.kind == "transcript" {
		return (rate*int64(b.seconds) + 59) / 60, nil
	}
	if b.kind == "audio" {
		// The length is only known once the track is made: hold the longest, settle what was made.
		return rate * audioMinutes, nil
	}
	if b.kind != "video" {
		return rate, nil
	}
	seconds := b.seconds
	if seconds <= 0 {
		seconds = b.model.Duration.Max
	}
	return rate * int64(seconds), nil
}

// charge is one job's held credits.
type charge struct {
	ID     string    `json:"id"`
	User   string    `json:"user"`
	Device string    `json:"device"` // the device token's hash, to know its owner without asking
	Held   int64     `json:"held"`
	Rate   int64     `json:"rate"` // per second for a video, per minute for audio and transcripts
	At     time.Time `json:"at"`
}

func hashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

type site struct {
	accounts Accounts
	client   *http.Client
}

// call posts to the website backend's media routes. A non-2xx answer comes back as status and error code.
func (s site) call(ctx context.Context, path string, body, out any) (int, string, string, json.RawMessage, error) {
	data, _ := json.Marshal(body)
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.accounts.URL+"/internal/media/"+path, bytes.NewReader(data))
	if err != nil {
		return 0, "", "", nil, err
	}
	req.Header.Set("Authorization", "Bearer "+s.accounts.Token)
	req.Header.Set("Content-Type", "application/json")
	res, err := s.client.Do(req)
	if err != nil {
		return 0, "", "", nil, err
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if res.StatusCode >= 300 {
		var e struct {
			Error struct {
				Code, Message string
				Detail        json.RawMessage
			} `json:"error"`
		}
		json.Unmarshal(raw, &e)
		return res.StatusCode, e.Error.Code, e.Error.Message, e.Error.Detail, nil
	}
	return res.StatusCode, "", "", nil, json.Unmarshal(raw, out)
}

// hold sets the job's price aside in the user's media credits, or says why it can't.
func (s *service) hold(ctx context.Context, device string, b bill, title string) (*charge, *Failure) {
	amount, bad := s.config.price(b)
	if bad != nil {
		return nil, bad
	}
	rate, _ := s.config.rate(b)
	var out struct {
		Charge struct {
			ID string `json:"id"`
		} `json:"charge"`
		User struct {
			ID string `json:"id"`
		} `json:"user"`
	}
	kind := b.kind
	if kind == "transcript" {
		kind = "audio" // the quota center knows pictures, videos and audio; the title says which it was
	}
	// A caller who leaves mid-hold must not leave a hold this service never heard back about.
	status, code, message, detail, err := s.site.call(context.WithoutCancel(ctx), "hold", map[string]any{
		"device_token": device, "amount": amount, "kind": kind, "model": b.model.ID, "title": title}, &out)
	switch {
	case err != nil || status >= 500:
		slog.Warn("media hold failed", "status", status, "error", err)
		return nil, &Failure{Kind: "limited", Message: "暂时无法扣减媒体积分，请稍后再试", RetryAfterMs: 10000, status: 503}
	case status == 402:
		var d struct{ Available int64 }
		json.Unmarshal(detail, &d)
		return nil, &Failure{Kind: "failed", Code: "insufficient_media_credits", status: 402,
			Message: fmt.Sprintf("媒体积分不足：这次需要 %d 积分，还剩 %d", amount, d.Available)}
	case status == 401:
		return nil, &Failure{Kind: "failed", Code: "unauthorized", Message: "唐伯虎账号登录已失效，请在客户端重新登录", status: 401}
	case status >= 300:
		return nil, &Failure{Kind: "failed", Code: code, Message: message, status: status}
	}
	return &charge{ID: out.Charge.ID, User: out.User.ID, Device: hashToken(device), Held: amount, Rate: rate, At: time.Now()}, nil
}

// end settles a charge (amount nil: all of it) or releases it, retrying in the
// background: the job is already done, so the caller doesn't wait. A charge
// that is never ended is released by the quota center after a day.
func (s *service) end(c *charge, settle bool, amount *int64, reason string) {
	go func() {
		path, body := "release", map[string]any{"charge_id": c.ID, "reason": reason}
		if settle {
			path, body = "settle", map[string]any{"charge_id": c.ID, "amount": amount}
		}
		for try := 0; try < 5; try++ {
			if try > 0 {
				time.Sleep(time.Duration(try*try) * 5 * time.Second)
			}
			var out json.RawMessage
			status, code, _, _, err := s.site.call(context.Background(), path, body, &out)
			if err == nil && (status < 300 || status == 409 || status == 404) {
				if status >= 300 {
					slog.Warn("media charge already ended", "charge", c.ID, "action", path, "code", code)
				}
				return
			}
			slog.Warn("media charge retry", "charge", c.ID, "action", path, "status", status, "error", err)
		}
		slog.Error("media charge not ended", "charge", c.ID, "action", path)
	}()
}

// finish ends a picture's charge, or a track's that failed, once the provider answered.
// An uncertain failure may have been billed by the provider, so it is charged.
func (s *service) finish(c *charge, bad *Failure) {
	switch {
	case bad == nil:
		s.end(c, true, nil, "")
	case bad.Uncertain:
		s.end(c, true, nil, "")
	default:
		s.end(c, false, nil, bad.Message)
	}
}

// metered work is charged by what the provider measured once it is done.
type metered interface{ used(*charge) *int64 }

// used is what a finished track costs: its length at the minute rate, rounded
// up to a whole credit. Nil, which settles the whole hold, when Ark gave no length.
func (a audioResult) used(c *charge) *int64 {
	if a.durationMs <= 0 || c.Rate <= 0 {
		slog.Warn("audio without a length, charged in full", "charge", c.ID)
		return nil
	}
	n := min(c.Held, (c.Rate*a.durationMs+59_999)/60_000)
	return &n
}

// ledger remembers which video task holds which charge until the task ends.
type ledger struct {
	mu    sync.Mutex
	file  string
	tasks map[string]*charge
}

func newLedger(file string) *ledger {
	l := &ledger{file: file, tasks: map[string]*charge{}}
	if file == "" {
		return l
	}
	if data, err := os.ReadFile(file); err == nil {
		json.Unmarshal(data, &l.tasks)
	}
	// The quota center gives back holds after a day; older entries can't be settled any more.
	for id, c := range l.tasks {
		if time.Since(c.At) > 48*time.Hour {
			delete(l.tasks, id)
		}
	}
	return l
}

func (l *ledger) save() {
	if l.file == "" {
		return
	}
	data, _ := json.Marshal(l.tasks)
	tmp := l.file + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err == nil {
		os.Rename(tmp, l.file)
	} else {
		slog.Error("ledger not saved", "file", filepath.Base(l.file), "error", err)
	}
}

func (l *ledger) put(task string, c *charge) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.tasks[task] = c
	l.save()
}

func (l *ledger) get(task string) *charge {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.tasks[task]
}

// take removes a task's charge, so only one poll ends it.
func (l *ledger) take(task string) *charge {
	l.mu.Lock()
	defer l.mu.Unlock()
	c := l.tasks[task]
	if c != nil {
		delete(l.tasks, task)
		l.save()
	}
	return c
}

// owns reports whether a device token belongs to the user who started a task.
func (s *service) owns(ctx context.Context, device string, c *charge) bool {
	if hashToken(device) == c.Device {
		return true
	}
	var out struct {
		User struct {
			ID string `json:"id"`
		} `json:"user"`
	}
	status, _, _, _, err := s.site.call(ctx, "whoami", map[string]string{"device_token": device}, &out)
	return err == nil && status == 200 && out.User.ID == c.User
}
