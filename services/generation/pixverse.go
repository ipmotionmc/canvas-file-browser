package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"math"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"net/url"
	"strconv"
	"time"
)

// PixVerse answers HTTP 200 with its own code: ErrCode 0 is success, anything else a failure.
type pixverseReply struct {
	ErrCode int             `json:"ErrCode"`
	ErrMsg  string          `json:"ErrMsg"`
	Resp    json.RawMessage `json:"Resp"`
}

// pixverseHeaders: the key, and a new trace ID per request. The trace ID is not an idempotency key.
func pixverseHeaders(req *http.Request, key string) {
	req.Header.Set("API-KEY", key)
	b := make([]byte, 16)
	rand.Read(b)
	b[6], b[8] = b[6]&0x0f|0x40, b[8]&0x3f|0x80
	req.Header.Set("Ai-trace-id", fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:]))
}

// pixverseFailure says what a nonzero ErrCode means for the caller.
func pixverseFailure(code int, message string) *Failure {
	detail := providerDetail(fmt.Sprintf("PixVerse %d: %s", code, message))
	switch code {
	case 500052, 500054, 500063:
		return &Failure{Kind: "failed", Code: "content_rejected", Message: "提示词或参考素材未通过内容审核", Detail: detail, status: 400}
	case 500044, 500069, 712008:
		// Not accepted: waiting is safe, nothing was made.
		return &Failure{Kind: "limited", Message: "生成服务繁忙，请稍后再试", RetryAfterMs: 30000, Detail: detail, status: 429}
	case 500090:
		return &Failure{Kind: "failed", Message: "供应商余额不足，请联系管理员", Detail: detail, status: 502}
	case 10004, 10005:
		return &Failure{Kind: "failed", Message: "生成服务的供应商密钥无效，请联系管理员", Detail: detail, status: 502}
	case 400018, 400019:
		return &Failure{Kind: "failed", Message: "提示词过长", Detail: detail, status: 400}
	}
	return &Failure{Kind: "failed", Message: "PixVerse 未接受请求", Detail: detail, status: 502}
}

// pixverseCall sends one request and returns Resp. A paid submission whose answer is unclear is reported, never repeated.
func (s *service) pixverseCall(ctx context.Context, c call, out any) *Failure {
	var reply pixverseReply
	if bad := s.gateway("pixverse").do(ctx, c, &reply); bad != nil {
		return bad
	}
	if reply.ErrCode != 0 {
		bad := pixverseFailure(reply.ErrCode, reply.ErrMsg)
		slog.Warn("pixverse rejected", "path", c.path, "code", reply.ErrCode, "detail", bad.Detail)
		return bad
	}
	if json.Unmarshal(reply.Resp, out) != nil {
		return &Failure{Kind: "failed", Message: "生成服务响应格式无效", Uncertain: c.submission, status: 502}
	}
	return nil
}

// pixverseUpload hands one reference to PixVerse and returns its ID: img_id for a picture, media_id for a clip or recording.
func (s *service) pixverseUpload(ctx context.Context, ref reference, name string) (int64, *Failure) {
	file, err := ref.open()
	if err != nil {
		return 0, failed("参考素材读取失败")
	}
	defer file.Close()
	var form bytes.Buffer
	w := multipart.NewWriter(&form)
	field, path := "file", "/openapi/v2/media/upload"
	if ref.kind == "image" {
		field, path = "image", "/openapi/v2/image/upload"
	}
	header := textproto.MIMEHeader{}
	header.Set("Content-Disposition", fmt.Sprintf(`form-data; name="%s"; filename="%s%s"`, field, name, extensions[ref.mime]))
	header.Set("Content-Type", ref.mime)
	part, _ := w.CreatePart(header)
	if _, err := io.Copy(part, file); err != nil {
		return 0, failed("参考素材读取失败")
	}
	w.Close()
	var resp struct {
		ImgID   int64 `json:"img_id"`
		MediaID int64 `json:"media_id"`
	}
	if bad := s.pixverseCall(ctx, call{path: path, form: form.Bytes(), formType: w.FormDataContentType(), timeout: 5 * time.Minute, limit: 1 << 16}, &resp); bad != nil {
		bad.Message = "参考素材上传失败：" + bad.Message
		return 0, bad
	}
	id := resp.ImgID
	if ref.kind != "image" {
		id = resp.MediaID
	}
	if id <= 0 {
		return 0, failed("参考素材上传响应无效")
	}
	return id, nil
}

// pixverseVideo: text alone goes to text-to-video, one first frame to image-to-video (its shape is kept), and
// references to fusion, where the prompt names each one @refN in attachment order.
func (s *service) pixverseVideo(ctx context.Context, r videoRequest, refs []reference, progress func(string)) (any, *Failure) {
	ids := make([]int64, len(refs))
	for i, ref := range refs {
		progress(fmt.Sprintf("正在上传参考素材 %d/%d", i+1, len(refs)))
		id, bad := s.pixverseUpload(ctx, ref, "ref"+strconv.Itoa(i+1))
		if bad != nil {
			return nil, bad
		}
		ids[i] = id
	}
	body := map[string]any{"model": r.model.Upstream["pixverse"], "prompt": r.Prompt, "duration": r.DurationSeconds,
		"quality": r.Resolution, "generate_audio_switch": *r.GenerateAudio}
	path := "/openapi/v2/video/text/generate"
	switch {
	case r.Frames:
		path, body["img_id"] = "/openapi/v2/video/img/generate", ids[0]
	case len(refs) > 0:
		path = "/openapi/v2/video/fusion/generate"
		body["aspect_ratio"] = r.AspectRatio
		lists := map[string][]map[string]any{}
		for i, ref := range refs {
			field := map[string]string{"image": "img_id", "video": "video_media_id", "audio": "audio_media_id"}[ref.kind]
			lists[ref.kind] = append(lists[ref.kind], map[string]any{field: ids[i], "ref_name": "ref" + strconv.Itoa(i+1)})
		}
		for kind, list := range lists {
			body[kind+"_references"] = list
		}
	default:
		body["aspect_ratio"] = r.AspectRatio
	}
	progress("正在提交 " + r.model.Label + " 视频任务")
	var task struct {
		VideoID int64 `json:"video_id"`
	}
	// Once submission starts, a closed connection must not lose the paid task's ID.
	if bad := s.pixverseCall(context.WithoutCancel(ctx), call{path: path, body: body, submission: true}, &task); bad != nil {
		return nil, bad
	}
	if task.VideoID <= 0 {
		return nil, &Failure{Kind: "failed", Message: "视频提交响应无效；请勿重复提交", Uncertain: true, status: 502}
	}
	id := "pixverse:" + strconv.FormatInt(task.VideoID, 10)
	slog.Info("video submitted", "task", id)
	return map[string]string{"id": id}, nil
}

func (s *service) pixversePoll(ctx context.Context, task string) (videoState, *Failure) {
	var result struct {
		Status         int     `json:"status"`
		URL            string  `json:"url"`
		Duration       float64 `json:"duration"`
		InputDuration  float64 `json:"input_video_duration"`
		OutputDuration float64 `json:"output_video_duration"`
	}
	if bad := s.pixverseCall(ctx, call{path: "/openapi/v2/video/result/" + url.PathEscape(task)}, &result); bad != nil {
		if bad.Kind == "failed" && !bad.Uncertain {
			bad.Kind = "transient"
		}
		return videoState{}, bad
	}
	switch result.Status {
	case 1:
		if len(result.URL) < 8 || result.URL[:8] != "https://" {
			return videoState{}, failed("视频已完成但缺少下载地址")
		}
		out := result.OutputDuration
		if out == 0 {
			out = result.Duration
		}
		// PixVerse also charges for reference clips: their length, rounded up once, plus the output.
		return videoState{State: "succeeded", URL: result.URL, seconds: int(math.Ceil(out) + math.Ceil(result.InputDuration))}, nil
	case 7:
		slog.Warn("video failed", "task", "pixverse:"+task, "detail", "moderation")
		return videoState{State: "failed", Reason: "生成的视频未通过内容审核", Detail: "PixVerse status 7"}, nil
	case 8:
		slog.Warn("video failed", "task", "pixverse:"+task, "detail", "generation failed")
		return videoState{State: "failed", Reason: "视频生成失败", Detail: "PixVerse status 8"}, nil
	}
	return videoState{State: "running"}, nil
}
