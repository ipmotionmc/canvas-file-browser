package main

import (
	"context"
	"log"
	"net/http"
	"regexp"
	"time"

	"bohu/site/stats"
)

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

func allowed(r stats.Report) bool {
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
	if s.Stats == nil {
		fail(w, 503, "unavailable", "使用统计暂时不可用")
		return
	}
	if !s.limits.allow("reports:"+clientIP(r), 60, 10*time.Minute) {
		fail(w, 429, "too_many_requests", "上报太频繁")
		return
	}
	var in struct {
		Install string         `json:"install"`
		Version string         `json:"version"`
		OS      string         `json:"os"`
		Reports []stats.Report `json:"reports"`
	}
	if !readJSON(r, &in) || !reportID.MatchString(in.Install) || !releaseVersion.MatchString(in.Version) ||
		in.OS != "mac" && in.OS != "windows" && in.OS != "linux" || len(in.Reports) == 0 || len(in.Reports) > 50 {
		fail(w, 400, "invalid_request", "请求格式不正确")
		return
	}
	taken := make([]stats.Report, 0, len(in.Reports))
	for _, report := range in.Reports {
		if !allowed(report) {
			continue
		}
		report.Install, report.Version, report.OS = in.Install, in.Version, in.OS
		taken = append(taken, report)
	}
	// Repeated because an answer got lost, a report is not counted again.
	if _, err := s.Stats.Add(r.Context(), taken); err != nil {
		log.Printf("count reports: %v", err)
		fail(w, 503, "unavailable", "使用统计暂时不可用")
		return
	}
	reply(w, 200, map[string]int{"taken": len(taken)})
}

// countDownload counts an installer sent on its way. It never keeps anyone from it.
func (s *Server) countDownload(ctx context.Context, platform, version string) {
	if s.Stats == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
	defer cancel()
	if _, err := s.Stats.Add(ctx, []stats.Report{{ID: randomHex(16), Name: "download", OS: platform, Version: version}}); err != nil {
		log.Printf("count a download: %v", err)
	}
}
