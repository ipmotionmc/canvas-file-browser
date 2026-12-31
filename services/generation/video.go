package main

import (
	"context"
	"log/slog"
	"net/url"
	"regexp"
	"strings"
)

type videoRequest struct {
	Prompt          string `json:"prompt"`
	Model           string `json:"model"`
	AspectRatio     string `json:"aspectRatio"`
	Resolution      string `json:"resolution"`
	DurationSeconds int    `json:"durationSeconds"`
	GenerateAudio   *bool  `json:"generateAudio"`
	Frames          bool   `json:"frames"`
	ReturnLastFrame bool   `json:"returnLastFrame"`
	promptRefs
	model     model
	withClips bool // reference clips, which some models also charge for
}

func (r *videoRequest) check(s *service, refs []reference) (bad *Failure) {
	if r.Resolution == "" {
		r.Resolution = "720p"
	}
	if r.GenerateAudio == nil {
		on := true
		r.GenerateAudio = &on
	}
	if bad = checkPrompt(r.Prompt); bad != nil {
		return bad
	}
	if r.model, bad = s.find("video", r.Model); bad != nil {
		return bad
	}
	follows := r.Frames && (r.model.InfersTask || r.model.FollowsFrames)
	if r.AspectRatio == "" {
		r.AspectRatio = "16:9"
		if follows {
			r.AspectRatio = "auto"
		}
	}
	if follows && r.AspectRatio != "auto" {
		return invalid(r.model.Label + " 的首尾帧视频跟随首帧画幅，请选择自适应")
	}
	if r.model.API == "pixverse" && !r.Frames && r.AspectRatio == "auto" && len(refs) == 0 {
		return invalid(r.model.Label + " 的文生视频需要指定画幅")
	}
	if r.DurationSeconds == -1 && r.model.FixedDuration {
		return invalid(r.model.Label + " 需要指定时长，不能由模型自动决定")
	}
	if bad = r.model.check(r.AspectRatio, r.Resolution, refs); bad != nil {
		return bad
	}
	// -1 lets the model decide.
	if r.DurationSeconds != -1 && (r.DurationSeconds < r.model.Duration.Min || r.DurationSeconds > r.model.Duration.Max) {
		return invalid("视频时长不受支持")
	}
	visual := 0
	for _, ref := range refs {
		if ref.kind != "audio" {
			visual++
		}
		if r.Frames && ref.kind != "image" {
			return invalid("首尾帧模式只能使用图片")
		}
	}
	if r.Frames && (len(refs) == 0 || len(refs) > 2) {
		return invalid("首尾帧模式需要一张首帧图片，可再加一张尾帧图片")
	}
	if r.Frames && r.model.Frames == 1 && len(refs) > 1 {
		return invalid(r.model.Label + " 只支持首帧，不支持尾帧")
	}
	for _, ref := range refs {
		r.withClips = r.withClips || ref.kind == "video"
	}
	mode := map[bool]string{true: "reference", false: "text"}[len(refs) > 0]
	if r.Frames {
		mode = "frames"
	}
	if !r.model.offers(mode) {
		return invalid(r.model.Label + " 不支持" + map[string]string{"text": "文生视频", "reference": "参考素材", "frames": "首尾帧"}[mode])
	}
	if r.Prompt, bad = r.render(r.model, r.Prompt, refs, r.Frames); bad != nil {
		return bad
	}
	if len(refs) > 0 && visual == 0 && !r.model.InfersTask {
		return invalid("参考模式至少需要一张图片或一个视频，不能只有音频")
	}
	return nil
}

func (s *service) video(ctx context.Context, r videoRequest, refs []reference, progress func(string)) (any, *Failure) {
	if r.model.API == "pixverse" {
		return s.pixverseVideo(ctx, r, refs, progress)
	}
	provider := s.config.provider(r.model)
	var assets, uploaded []string
	var bad *Failure
	if routes[provider].assets != "" {
		assets, bad = s.stage(ctx, provider, refs, progress)
	} else {
		// Ark accepts 64 MB in one request, and embedding adds a third.
		assets, uploaded, bad = s.attach(ctx, refs, 40<<20, progress)
	}
	if bad != nil {
		s.remove(ctx, uploaded...)
		return nil, bad
	}
	content := []any{map[string]string{"type": "text", "text": r.Prompt}}
	clips := false
	for i, link := range assets {
		clips = clips || refs[i].kind == "video"
		role, field := "reference_"+refs[i].kind, refs[i].kind+"_url"
		if r.Frames {
			role = []string{"first_frame", "last_frame"}[i]
		}
		content = append(content, map[string]any{"type": field, field: map[string]string{"url": link}, "role": role})
	}
	ratio := r.AspectRatio
	if ratio == "auto" {
		ratio = "adaptive"
	}
	body := map[string]any{"model": r.model.Upstream[provider], "content": content, "ratio": ratio, "duration": r.DurationSeconds,
		"resolution": r.Resolution, "generate_audio": *r.GenerateAudio, "watermark": false}
	// With an adaptive shape the prompt may also ask to edit or extend a clip. A fixed shape rules that out,
	// so saying so turns a late failure into an early one. Older models reject the field.
	if r.model.InfersTask && clips && ratio != "adaptive" {
		body["omni_reference_task_type"] = "reference"
	}
	if r.ReturnLastFrame {
		body["return_last_frame"] = true
	}
	progress("正在提交 " + r.model.Label + " 视频任务")
	var task struct {
		ID string `json:"id"`
	}
	// Once submission starts, a closed connection must not lose the paid task's ID.
	if bad := s.gateway(provider).do(context.WithoutCancel(ctx), call{path: routes[provider].tasks, submission: true, body: body}, &task); bad != nil {
		if !bad.Uncertain {
			s.remove(ctx, uploaded...)
		}
		return nil, bad
	}
	id := provider + ":" + task.ID
	if !taskID.MatchString(id) {
		return nil, &Failure{Kind: "failed", Message: "视频提交响应无效；请勿重复提交", Uncertain: true, status: 502}
	}
	s.keep(id, uploaded)
	slog.Info("video submitted", "task", id)
	return map[string]string{"id": id}, nil
}

var taskID = regexp.MustCompile(`^(ppio|novita|volcengine|pixverse):[\w.-]{1,200}$`)

type videoState struct {
	State        string `json:"state"`
	URL          string `json:"url,omitempty"`
	LastFrameURL string `json:"lastFrameUrl,omitempty"`
	Reason       string `json:"reason,omitempty"`
	Detail       string `json:"detail,omitempty"`
	seconds      int    // how long the finished video is, when the provider says
}

// keep remembers linked references until their task ends, since a queued task may read them late, and returns
// the ones it held before. A restart forgets them, so the bucket should also expire this prefix.
func (s *service) keep(id string, keys []string) []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	held := s.linked[id]
	delete(s.linked, id)
	if len(keys) > 0 {
		s.linked[id] = keys
	}
	return held
}

func (s *service) poll(ctx context.Context, id string) (videoState, *Failure) {
	if !taskID.MatchString(id) {
		return videoState{}, invalid("视频任务编号无效")
	}
	provider, task, _ := strings.Cut(id, ":")
	if provider == "pixverse" {
		return s.pixversePoll(ctx, task)
	}
	var status struct {
		Status  string `json:"status"`
		Content struct {
			VideoURL     string `json:"video_url"`
			LastFrameURL string `json:"last_frame_url"`
		} `json:"content"`
		Error struct {
			Code    string `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
		Duration int `json:"duration"`
	}
	if bad := s.gateway(provider).do(ctx, call{path: routes[provider].tasks + "/" + url.PathEscape(task)}, &status); bad != nil {
		return videoState{}, bad
	}
	switch status.Status {
	case "failed", "expired", "cancelled", "succeeded":
		s.remove(ctx, s.keep(id, nil)...)
	}
	switch status.Status {
	case "queued", "pending", "running", "processing":
		return videoState{State: "running"}, nil
	case "failed", "expired", "cancelled":
		detail := providerDetail(strings.TrimSpace(status.Status + " " + status.Error.Code + ": " + status.Error.Message))
		slog.Warn("video failed", "task", id, "detail", detail)
		return videoState{State: "failed", Reason: rejectionReason(status.Error.Code), Detail: detail}, nil
	case "succeeded":
		if !strings.HasPrefix(status.Content.VideoURL, "https://") {
			return videoState{}, failed("视频已完成但缺少下载地址")
		}
		return videoState{State: "succeeded", URL: status.Content.VideoURL, LastFrameURL: status.Content.LastFrameURL, seconds: status.Duration}, nil
	}
	return videoState{}, failed("视频任务状态响应无效")
}
