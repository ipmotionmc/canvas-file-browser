package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"log"
	"net/http"
	"regexp"
	"sync"
	"time"
)

// Report is one thing that happened, as the quota center counts it for the website's app: what a client did,
// or an installer that was downloaded here.
type Report struct {
	ID      string            `json:"id"`
	Name    string            `json:"name"`
	At      int64             `json:"at,omitempty"`
	Install string            `json:"install,omitempty"`
	Version string            `json:"version,omitempty"`
	OS      string            `json:"os,omitempty"`
	Props   map[string]string `json:"props,omitempty"`
	Value   int64             `json:"value,omitempty"`
}

var (
	reportID  = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
	modelName = regexp.MustCompile(`^[a-z0-9][a-z0-9._/-]{0,39}$`)
	mediaKind = regexp.MustCompile(`^(image|video|audio)$`)
)

// clientReports is all a client may say, and with which words. Anything else is turned away, so a mistake in a
// client can't send a name, a path or a prompt any further than this. Keep it in step with src/core/usageReports.ts.
var clientReports = map[string]map[string]*regexp.Regexp{
	"app_open":         {},
	"sign_in":          {},
	"chat_start":       {"agent": regexp.MustCompile(`^(codex|claude)$`), "model": modelName},
	"generation_start": {"kind": mediaKind, "model": modelName},
	"generation_end":   {"kind": mediaKind, "model": modelName, "result": regexp.MustCompile(`^(ok|failed)$`)},
	"update_done":      {"from": releaseVersion},
	"error":            {"area": regexp.MustCompile(`^(agent|generation|update|crash|window)$`), "kind": regexp.MustCompile(`^(codex|claude|image|video|audio|page|process)$`)},
}

func allowed(r Report) bool {
	words, ok := clientReports[r.Name]
	if !ok || !reportID.MatchString(r.ID) || r.Value < 0 || r.Value > 86400 || r.Value != 0 && r.Name != "generation_end" {
		return false
	}
	for key, value := range r.Props {
		if word := words[key]; word == nil || !word.MatchString(value) {
			return false
		}
	}
	return true
}

// deviceReports takes what a client counted. It needs no sign-in, and nothing here ties it to an account: a
// token sent along is not looked at.
func (s *Server) deviceReports(w http.ResponseWriter, r *http.Request) {
	if s.Reports == nil {
		fail(w, 404, "not_found", "没有开启使用统计")
		return
	}
	if !s.limits.allow("reports:"+clientIP(r), 60, 10*time.Minute) {
		fail(w, 429, "too_many_requests", "上报太频繁")
		return
	}
	var in struct {
		Install string   `json:"install"`
		Version string   `json:"version"`
		OS      string   `json:"os"`
		Reports []Report `json:"reports"`
	}
	if !readJSON(r, &in) || !reportID.MatchString(in.Install) || !releaseVersion.MatchString(in.Version) ||
		in.OS != "mac" && in.OS != "windows" && in.OS != "linux" || len(in.Reports) == 0 || len(in.Reports) > 50 {
		fail(w, 400, "invalid_request", "请求格式不正确")
		return
	}
	taken := 0
	for _, report := range in.Reports {
		if !allowed(report) {
			continue
		}
		report.Install, report.Version, report.OS = in.Install, in.Version, in.OS
		s.Reports.add(report)
		taken++
	}
	reply(w, 200, map[string]int{"taken": taken})
}

// reporter passes reports on to the quota center in the background. Nobody waits for it, and what does not
// fit while the quota center is away is dropped.
type reporter struct {
	quota *Quota
	every time.Duration

	mu      sync.Mutex
	waiting []Report
	told    time.Time
}

const (
	reportsKept  = 5000
	reportsBatch = 100
)

func (p *reporter) add(r Report) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if len(p.waiting) < reportsKept {
		p.waiting = append(p.waiting, r)
	}
}

// download counts an installer sent on its way.
func (p *reporter) download(platform, version string) {
	if p == nil {
		return
	}
	id := make([]byte, 16)
	rand.Read(id)
	p.add(Report{ID: hex.EncodeToString(id), Name: "download", At: time.Now().UnixMilli(), OS: platform, Version: version})
}

func (p *reporter) run(ctx context.Context) {
	tick := time.NewTicker(p.every)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			// One last try, within the time the service has to stop.
			last, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			defer cancel()
			p.send(last)
			return
		case <-tick.C:
			p.send(ctx)
		}
	}
}

func (p *reporter) send(ctx context.Context) {
	for {
		p.mu.Lock()
		batch := p.waiting[:min(len(p.waiting), reportsBatch)]
		p.mu.Unlock()
		if len(batch) == 0 {
			return
		}
		err := p.quota.call(ctx, http.MethodPost, "/api/v1/stats", map[string]any{"reports": batch}, nil)
		var refused *QuotaError
		if errors.As(err, &refused) && (refused.Status == 0 || refused.Status >= 500) {
			p.tell(err) // away for now: the same reports go again later, and their ids keep them from counting twice
			return
		}
		if err != nil {
			p.tell(err) // it will not take them any other time either
		}
		p.mu.Lock()
		p.waiting = append([]Report(nil), p.waiting[len(batch):]...)
		p.mu.Unlock()
	}
}

// tell writes a failure down once an hour.
func (p *reporter) tell(err error) {
	if time.Since(p.told) > time.Hour {
		p.told = time.Now()
		log.Printf("usage reports: %v", err)
	}
}
