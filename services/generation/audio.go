package main

import (
	"context"
	"strings"
	"time"
)

type audioRequest struct {
	Prompt     string `json:"prompt"`
	Model      string `json:"model"`
	Format     string `json:"format"`
	SpeechRate int    `json:"speechRate"`
	Loudness   int    `json:"loudness"`
	Pitch      int    `json:"pitch"`
	Subtitles  bool   `json:"subtitles"`
	promptRefs
	model      model
	withVideo  bool // a reference video costs more per minute
}

// audioMinutes is the longest track Seed Audio makes, and what a track is held at.
const audioMinutes = 6

// audioResult is what the client gets. The length stays here, to settle the charge.
type audioResult struct {
	URL          string `json:"url"`
	SubtitlesURL string `json:"subtitlesUrl,omitempty"`
	durationMs   int64
}

func (r *audioRequest) check(s *service, refs []reference) (bad *Failure) {
	if r.Format == "" {
		r.Format = "mp3"
	}
	if bad = checkPrompt(r.Prompt); bad != nil {
		return bad
	}
	if len([]rune(r.Prompt)) > 10000 {
		return invalid("音频提示词最多 10000 字")
	}
	if r.model, bad = s.find("audio", r.Model); bad != nil {
		return bad
	}
	if bad = r.model.check("", r.Format, refs); bad != nil {
		return bad
	}
	if r.Prompt, bad = r.render(r.model, r.Prompt, refs, false); bad != nil {
		return bad
	}
	if r.SpeechRate < -50 || r.SpeechRate > 100 || r.Loudness < -50 || r.Loudness > 100 || r.Pitch < -12 || r.Pitch > 12 {
		return invalid("语速、音量或音调超出范围")
	}
	total := int64(0)
	for _, ref := range refs {
		if ref.kind == "image" && len(refs) > 1 {
			return invalid("音频参考图片只能单独使用一张，不能与音频或视频混用")
		}
		if ref.kind == "video" && !s.config.Storage.ready() {
			return &Failure{Kind: "failed", Message: "参考视频需要在生成服务配置 storage", status: 503}
		}
		if ref.kind == "video" {
			r.withVideo = true
		}
		if ref.kind != "video" {
			total += ref.size
		}
	}
	if total > 90<<20 {
		return invalid("音频参考素材合计不超过 90 MB")
	}
	return nil
}

// Seed Audio answers synchronously with a link that is valid for a day.
func (s *service) audio(ctx context.Context, r audioRequest, refs []reference, progress func(string)) (any, *Failure) {
	assets, uploaded, bad := s.attach(ctx, refs, 90<<20, progress)
	defer s.remove(ctx, uploaded...)
	if bad != nil {
		return nil, bad
	}
	content := []any{map[string]string{"type": "text", "text": r.Prompt}}
	for i, link := range assets {
		field := refs[i].kind + "_url"
		content = append(content, map[string]any{"type": field, field: map[string]string{"url": link}, "role": "reference_" + refs[i].kind})
	}
	body := map[string]any{"model": r.model.Upstream["volcengine"], "content": content, "output_format": r.Format,
		"audio_config": map[string]int{"speech_rate": r.SpeechRate, "loudness_rate": r.Loudness, "pitch_rate": r.Pitch}}
	if r.Subtitles {
		body["include"] = []string{"subtitles.srt"}
	}
	progress("正在生成音频")
	var response struct {
		Content struct {
			Audios []struct {
				URL string `json:"url"`
			} `json:"audios"`
			Subtitles []struct {
				Format string `json:"format"`
				URL    string `json:"url"`
			} `json:"subtitles"`
		} `json:"content"`
		Usage struct {
			DurationMs int64 `json:"duration_ms"`
		} `json:"usage"`
		Error struct {
			Code string `json:"code"`
		} `json:"error"`
	}
	bad = s.gateway("volcengine").do(context.WithoutCancel(ctx), call{
		path: "/api/v3/contents/generations", timeout: 10 * time.Minute, submission: true, body: body}, &response)
	if bad != nil {
		return nil, bad
	}
	if reason := rejectionReason(response.Error.Code); reason != "" {
		return nil, failed(reason)
	}
	if len(response.Content.Audios) == 0 || !strings.HasPrefix(response.Content.Audios[0].URL, "https://") {
		return nil, &Failure{Kind: "failed", Message: "音频生成响应缺少下载地址，请勿重复提交", Uncertain: true, status: 502}
	}
	result := audioResult{URL: response.Content.Audios[0].URL, durationMs: response.Usage.DurationMs}
	for _, item := range response.Content.Subtitles {
		if item.Format == "srt" && strings.HasPrefix(item.URL, "https://") {
			result.SubtitlesURL = item.URL
		}
	}
	return result, nil
}
