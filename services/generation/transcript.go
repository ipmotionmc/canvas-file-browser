package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Recordings become text through Paraformer on 阿里云百炼. It reads a file by link only, so the recording goes
// to the temporary storage 百炼 offers for its own models: same region, gone after 48 hours, no bucket to set up.

// transcriber is kept out of models.json: that catalog is what can be generated, which this is not.
var transcriber = model{ID: "paraformer-v2", Kind: "transcript", Label: "Paraformer 语音转文字", API: "paraformer",
	Upstream: map[string]string{"aliyun": "paraformer-v2"}}

const (
	maxTranscriptSeconds = 12 * 3600
	// The client waits 40 minutes for an answer.
	transcriptWait = 35 * time.Minute
)

type transcriptRequest struct {
	// Seconds is the recording's length as the client measured it, and what is held before the work.
	Seconds  int  `json:"seconds"`
	Speakers bool `json:"speakers"`
	account  bool // paid with a signed-in user's credits
}

func (r *transcriptRequest) check(s *service, refs []reference) *Failure {
	if s.config.provider(transcriber) == "" {
		return &Failure{Kind: "failed", Message: "当前生成服务还没有开启语音转文字", status: 503}
	}
	if len(refs) != 1 || refs[0].kind != "audio" {
		return invalid("语音转文字每次需要一份录音")
	}
	if r.Seconds < 1 || r.Seconds > maxTranscriptSeconds {
		return invalid("录音时长需在 12 小时以内")
	}
	return nil
}

func (r *transcriptRequest) bill() bill {
	return bill{kind: "transcript", model: transcriber, size: "text", seconds: r.Seconds}
}

// Times are in milliseconds from the start of the recording. A word carries the punctuation that follows it.
type transcriptWord struct {
	Begin int64  `json:"begin"`
	End   int64  `json:"end"`
	Text  string `json:"text"`
}
type transcriptSentence struct {
	transcriptWord
	Speaker *int             `json:"speaker,omitempty"`
	Words   []transcriptWord `json:"words"`
}
type transcriptResult struct {
	Sentences []transcriptSentence `json:"sentences"`
	// SpeechSeconds is what Paraformer bills: silence and music are free.
	SpeechSeconds int64 `json:"speechSeconds"`
}

func (t transcriptResult) used(c *charge) *int64 {
	n := min(c.Held, (c.Rate*t.SpeechSeconds+59)/60)
	return &n
}

// aliyunHeaders signs a request. Transcription is only offered as a task, and the temporary storage's links need a flag.
func aliyunHeaders(req *http.Request, key string) {
	req.Header.Set("Authorization", "Bearer "+key)
	if req.Method == http.MethodPost {
		req.Header.Set("X-DashScope-Async", "enable")
		req.Header.Set("X-DashScope-OssResourceResolve", "enable")
	}
}

// lend puts a recording where Paraformer can read it and returns its oss:// link.
func (s *service) lend(ctx context.Context, g gateway, ref reference) (string, *Failure) {
	var policy struct {
		Data struct {
			Host      string `json:"upload_host"`
			Dir       string `json:"upload_dir"`
			KeyID     string `json:"oss_access_key_id"`
			Signature string `json:"signature"`
			Policy    string `json:"policy"`
			ACL       string `json:"x_oss_object_acl"`
			Forbid    string `json:"x_oss_forbid_overwrite"`
		} `json:"data"`
	}
	if bad := g.do(ctx, call{path: "/api/v1/uploads?action=getPolicy&model=" + url.QueryEscape(transcriber.Upstream["aliyun"])}, &policy); bad != nil {
		return "", &Failure{Kind: "failed", Message: "录音上传失败，尚未提交转写", Detail: bad.Detail, status: 502}
	}
	p := policy.Data
	if p.Host == "" || p.Dir == "" {
		return "", failed("录音上传失败，尚未提交转写")
	}
	file, err := ref.open()
	if err != nil {
		return "", failed("录音读取失败")
	}
	defer file.Close()
	key := p.Dir + "/" + randomName() + extensions[ref.mime]
	// The storage takes a form whose file comes last and whose length is known, so the form is built around the file.
	var form bytes.Buffer
	w := multipart.NewWriter(&form)
	for _, field := range [][2]string{{"OSSAccessKeyId", p.KeyID}, {"Signature", p.Signature}, {"policy", p.Policy}, {"x-oss-object-acl", p.ACL},
		{"x-oss-forbid-overwrite", p.Forbid}, {"key", key}, {"success_action_status", "200"}} {
		w.WriteField(field[0], field[1])
	}
	w.CreateFormFile("file", "recording"+extensions[ref.mime])
	head := bytes.Clone(form.Bytes())
	form.Reset()
	w.Close()
	ctx, cancel := context.WithTimeout(ctx, 15*time.Minute)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, p.Host, io.MultiReader(bytes.NewReader(head), file, &form))
	if err != nil {
		return "", failed("录音上传失败，尚未提交转写")
	}
	req.ContentLength = int64(len(head)) + ref.size + int64(form.Len())
	req.Header.Set("Content-Type", w.FormDataContentType())
	res, err := s.http.Do(req)
	if err == nil {
		defer res.Body.Close()
		raw, _ := io.ReadAll(io.LimitReader(res.Body, 4<<10))
		if res.StatusCode < 300 {
			return "oss://" + key, nil
		}
		err = fmt.Errorf("HTTP %d %s", res.StatusCode, raw)
	}
	detail := providerDetail(err.Error())
	slog.Warn("recording upload failed", "error", detail)
	return "", &Failure{Kind: "failed", Message: "录音上传失败，尚未提交转写", Detail: detail, status: 502}
}

type paraformerTask struct {
	Output struct {
		TaskID  string `json:"task_id"`
		Status  string `json:"task_status"`
		Code    string `json:"code"`
		Message string `json:"message"`
		Results []struct {
			URL     string `json:"transcription_url"`
			Status  string `json:"subtask_status"`
			Code    string `json:"code"`
			Message string `json:"message"`
		} `json:"results"`
	} `json:"output"`
	Usage struct {
		Duration int64 `json:"duration"`
	} `json:"usage"`
}

func (s *service) transcript(ctx context.Context, r transcriptRequest, refs []reference, progress func(string)) (any, *Failure) {
	g := s.gateway("aliyun")
	progress("正在上传录音")
	link, bad := s.lend(ctx, g, refs[0])
	if bad != nil {
		return nil, bad
	}
	progress("正在转写")
	// Billed from here on, so it is followed to its end even when the caller leaves.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), transcriptWait)
	defer cancel()
	parameters := map[string]any{"channel_id": []int{0}}
	if r.Speakers {
		parameters["diarization_enabled"] = true
	}
	var task paraformerTask
	if bad := g.do(ctx, call{path: "/api/v1/services/audio/asr/transcription", submission: true, body: map[string]any{
		"model": transcriber.Upstream["aliyun"], "input": map[string]any{"file_urls": []string{link}}, "parameters": parameters}}, &task); bad != nil {
		return nil, bad
	}
	id := task.Output.TaskID
	if id == "" {
		return nil, &Failure{Kind: "failed", Message: "转写提交响应无效，请勿重复提交", Uncertain: true, status: 502}
	}
	if task, bad = s.follow(ctx, g, id); bad != nil {
		return nil, bad
	}
	out := task.Output
	code, message := out.Code, out.Message
	if len(out.Results) > 0 && out.Results[0].Code != "" {
		code, message = out.Results[0].Code, out.Results[0].Message
	}
	if strings.Contains(code, "NO_VALID_FRAGMENT") || strings.Contains(code, "NO_WORDS") {
		return nil, failed("这段录音里没有听到说话声")
	}
	if out.Status != "SUCCEEDED" || len(out.Results) == 0 || out.Results[0].Status != "SUCCEEDED" || out.Results[0].URL == "" {
		return nil, &Failure{Kind: "failed", Message: "转写失败，请检查录音文件", Detail: providerDetail(strings.TrimSpace(code + ": " + message)), status: 502}
	}
	return s.readTranscript(ctx, out.Results[0].URL, task.Usage.Duration, r)
}

// follow asks for a task until it ended. Asking is free, so an interrupted question is asked again.
func (s *service) follow(ctx context.Context, g gateway, id string) (paraformerTask, *Failure) {
	for misses := 0; ; {
		select {
		case <-ctx.Done():
			return paraformerTask{}, &Failure{Kind: "failed", Message: "等待转写结果超时，未重复提交", Uncertain: true, status: 502}
		case <-time.After(s.pollInterval):
		}
		var task paraformerTask
		bad := g.do(ctx, call{path: "/api/v1/tasks/" + url.PathEscape(id)}, &task)
		if bad != nil {
			if misses++; bad.Kind == "transient" && misses < 10 {
				continue
			}
			bad.Kind, bad.Uncertain = "failed", true
			return task, bad
		}
		misses = 0
		if status := task.Output.Status; status != "PENDING" && status != "RUNNING" && status != "SUSPENDED" {
			return task, nil
		}
	}
}

// readTranscript fetches the finished text. The link carries its own signature, so the key stays out of it.
func (s *service) readTranscript(ctx context.Context, link string, billed int64, r transcriptRequest) (any, *Failure) {
	var file struct {
		Properties struct {
			Duration int64 `json:"original_duration_in_milliseconds"`
		} `json:"properties"`
		Transcripts []struct {
			Speech    int64 `json:"content_duration_in_milliseconds"`
			Sentences []struct {
				Begin   int64  `json:"begin_time"`
				End     int64  `json:"end_time"`
				Text    string `json:"text"`
				Speaker *int   `json:"speaker_id"`
				Words   []struct {
					Begin       int64  `json:"begin_time"`
					End         int64  `json:"end_time"`
					Text        string `json:"text"`
					Punctuation string `json:"punctuation"`
				} `json:"words"`
			} `json:"sentences"`
		} `json:"transcripts"`
	}
	// It is handed out as http; the same address answers https.
	if rest, plain := strings.CutPrefix(link, "http://"); plain && strings.Contains(rest, ".aliyuncs.com/") {
		link = "https://" + rest
	}
	var err error
	for try := 0; try < 4; try++ {
		if try > 0 {
			time.Sleep(time.Duration(try) * s.pollInterval)
		}
		if err = s.fetchJSON(ctx, link, 128<<20, &file); err == nil {
			break
		}
	}
	if err != nil {
		detail := providerDetail(err.Error())
		slog.Warn("transcript not fetched", "error", detail)
		return nil, &Failure{Kind: "failed", Message: "转写已完成，但结果下载失败", Detail: detail, Uncertain: true, status: 502}
	}
	// The length decides what is held, so a caller who understates it pays that and gets nothing.
	if r.account && file.Properties.Duration > int64(r.Seconds)*1020+5000 {
		return nil, &Failure{Kind: "failed", Message: "录音比提交的时长更长，请重新转写", Uncertain: true, status: 400}
	}
	result := transcriptResult{Sentences: []transcriptSentence{}, SpeechSeconds: billed}
	if len(file.Transcripts) > 0 {
		track := file.Transcripts[0]
		if billed <= 0 {
			result.SpeechSeconds = (track.Speech + 999) / 1000
		}
		for _, from := range track.Sentences {
			sentence := transcriptSentence{transcriptWord{from.Begin, from.End, from.Text}, from.Speaker, []transcriptWord{}}
			for _, word := range from.Words {
				sentence.Words = append(sentence.Words, transcriptWord{word.Begin, word.End, word.Text + word.Punctuation})
			}
			result.Sentences = append(result.Sentences, sentence)
		}
	}
	slog.Info("transcript", "recorded", file.Properties.Duration/1000, "speech", result.SpeechSeconds)
	return result, nil
}

func (s *service) fetchJSON(ctx context.Context, link string, limit int64, out any) error {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, link, nil)
	if err != nil {
		return err
	}
	res, err := s.http.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return fmt.Errorf("HTTP %d", res.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(res.Body, limit)).Decode(out)
}
