package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"strings"
	"testing"
)

func TestGPTImageSizes(t *testing.T) {
	for _, c := range []struct{ ratio, size, want string }{
		{"1:1", "1K", "1024x1024"}, {"3:2", "1K", "1248x832"}, {"16:9", "2K", "2720x1536"}, {"1:1", "4K", "2880x2880"},
		{"16:9", "4K", "3840x2160"}, {"21:9", "4K", "3840x1632"}, {"9:16", "1K", "768x1360"},
	} {
		got, bad := gptImageSize(c.ratio, c.size)
		if bad != nil || got != c.want {
			t.Errorf("%s %s: %s %v, want %s", c.ratio, c.size, got, bad, c.want)
		}
		var w, h int
		if _, err := fmt.Sscanf(got, "%dx%d", &w, &h); err != nil || w%16 != 0 || h%16 != 0 || w*h > gptImageMaxPixels || w*h < gptImageMinPixels || max(w, h) > gptImageMaxSide {
			t.Errorf("%s breaks the limits", got)
		}
	}
	for _, bad := range [][2]string{{"4:1", "1K"}, {"1:1", "8K"}, {"x", "1K"}} {
		if _, f := gptImageSize(bad[0], bad[1]); f == nil {
			t.Errorf("%v accepted", bad)
		}
	}
}

func TestGPTImageGeneratesAndEdits(t *testing.T) {
	api, up := start(t, func(c *Config) { c.Image.Provider = "novita" })
	var edit struct {
		fields map[string]string
		files  []string
	}
	up.respond = func(w http.ResponseWriter, r *http.Request) bool {
		if !strings.HasPrefix(r.URL.Path, "/openai/v1/images/") {
			return false
		}
		if r.URL.Path == "/openai/v1/images/edits" {
			_, params, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
			reader := multipart.NewReader(r.Body, params["boundary"])
			edit.fields = map[string]string{}
			for part, err := reader.NextPart(); err == nil; part, err = reader.NextPart() {
				data, _ := io.ReadAll(part)
				if part.FileName() != "" {
					edit.files = append(edit.files, part.FormName()+"="+string(data)+":"+part.Header.Get("Content-Type"))
				} else {
					edit.fields[part.FormName()] = string(data)
				}
			}
		}
		io.WriteString(w, `{"data":[{"b64_json":"aW1hZ2U="}],"usage":{"output_tokens":196}}`)
		return true
	}
	// Text alone: generations with the size worked out from the shape, and the default tier.
	status, lines := post(t, api.URL+"/v1/images", `{"prompt":"白鹭","model":"gpt-image-2","aspectRatio":"16:9","imageSize":"2K"}`)
	if status != 200 || lines[len(lines)-1]["data"] != "aW1hZ2U=" {
		t.Fatal(status, lines)
	}
	body := up.bodies["POST /openai/v1/images/generations"]
	if body["model"] != "gpt-image-2" || body["size"] != "2720x1536" || body["quality"] != "medium" || body["n"] != 1.0 || body["prompt"] != "白鹭" {
		t.Fatal(body)
	}
	// With references: edits, each picture as image[], and the prompt naming them the usual way.
	_, lines = post(t, api.URL+"/v1/images", `{"prompt":"把 ⟦2⟧ 的配色用在 ⟦1⟧ 上","template":true,"notes":[{"name":"a.png"},{"name":"b.png"}],"model":"gpt-image-2","aspectRatio":"1:1","imageSize":"1K","quality":"high"}`,
		file{"image/png", "A"}, file{"image/jpeg", "B"})
	if lines[len(lines)-1]["data"] != "aW1hZ2U=" {
		t.Fatal(lines)
	}
	if edit.fields["size"] != "1024x1024" || edit.fields["quality"] != "high" || !strings.HasPrefix(edit.fields["prompt"], "把 Image 2 的配色用在 Image 1 上\n\nAttached reference mapping") ||
		strings.Join(edit.files, ",") != "image[]=A:image/png,image[]=B:image/jpeg" {
		t.Fatal(edit)
	}
	// A tier it does not have, a model without tiers given one, and a shape too long are refused before anything is paid.
	for _, request := range []string{`{"prompt":"x","model":"gpt-image-2","quality":"ultra"}`, `{"prompt":"x","quality":"high"}`, `{"prompt":"x","model":"gpt-image-2","aspectRatio":"8:1"}`} {
		if status, _ := post(t, api.URL+"/v1/images", request); status != 400 {
			t.Error(request, status)
		}
	}
}

func TestPixVerse(t *testing.T) {
	api, up := start(t, func(c *Config) { c.Keys["pixverse"] = "pv-key" })
	uploads, traces := []string{}, map[string]bool{}
	up.respond = func(w http.ResponseWriter, r *http.Request) bool {
		if !strings.HasPrefix(r.URL.Path, "/openapi/") {
			return false
		}
		if r.Header.Get("API-KEY") != "pv-key" || r.Header.Get("Authorization") != "" || len(r.Header.Get("Ai-trace-id")) != 36 || traces[r.Header.Get("Ai-trace-id")] {
			t.Error("PixVerse headers", r.Header)
		}
		traces[r.Header.Get("Ai-trace-id")] = true
		switch r.URL.Path {
		case "/openapi/v2/image/upload", "/openapi/v2/media/upload":
			_, params, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
			part, _ := multipart.NewReader(r.Body, params["boundary"]).NextPart()
			data, _ := io.ReadAll(part)
			uploads = append(uploads, part.FormName()+"="+string(data))
			io.WriteString(w, `{"ErrCode":0,"ErrMsg":"success","Resp":{"img_id":`+map[bool]string{true: "11", false: "0"}[part.FormName() == "image"]+`,"media_id":22}}`)
		case "/openapi/v2/video/result/7":
			io.WriteString(w, `{"ErrCode":0,"Resp":{"status":1,"url":"https://cdn.test/p.mp4","output_video_duration":5,"input_video_duration":4.2}}`)
		case "/openapi/v2/video/result/8":
			io.WriteString(w, `{"ErrCode":0,"Resp":{"status":7}}`)
		default:
			io.WriteString(w, `{"ErrCode":0,"ErrMsg":"success","Resp":{"video_id":7,"credits":80}}`)
		}
		return true
	}
	video := func(request string, files ...file) map[string]any {
		t.Helper()
		status, lines := post(t, api.URL+"/v1/videos", request, files...)
		if status != 200 || lines[len(lines)-1]["id"] != "pixverse:7" {
			t.Fatal(status, lines)
		}
		return lines[len(lines)-1]
	}
	// Text alone.
	video(`{"prompt":"白鹭掠过湖面","model":"pixverse-v7","aspectRatio":"9:16","resolution":"2k","durationSeconds":8,"generateAudio":false}`)
	body := up.bodies["POST /openapi/v2/video/text/generate"]
	if body["model"] != "v7" || body["quality"] != "2k" || body["duration"] != 8.0 || body["aspect_ratio"] != "9:16" || body["generate_audio_switch"] != false {
		t.Fatal(body)
	}
	// References: uploaded first, then fusion naming each @refN in attachment order across kinds.
	video(`{"prompt":"⟦1⟧ 在 ⟦2⟧ 里走过","template":true,"notes":[{"name":"人.png"},{"name":"雨.mp4"},{"name":"声.mp3"}],"model":"pixverse-v7","durationSeconds":5}`,
		file{"image/png", "P"}, file{"video/mp4", "V"}, file{"audio/mpeg", "S"})
	if strings.Join(uploads, ",") != "image=P,file=V,file=S" {
		t.Fatal(uploads)
	}
	text, _ := json.Marshal(up.bodies["POST /openapi/v2/video/fusion/generate"])
	for _, want := range []string{`"prompt":"@ref1 在 @ref2 里走过 @ref3"`, `"image_references":[{"img_id":11,"ref_name":"ref1"}]`,
		`"video_references":[{"ref_name":"ref2","video_media_id":22}]`, `"audio_references":[{"audio_media_id":22,"ref_name":"ref3"}]`, `"aspect_ratio":"16:9"`} {
		if !strings.Contains(string(text), want) {
			t.Fatal(want, string(text))
		}
	}
	// One first frame: image-to-video, which keeps the picture's shape, so no shape is sent.
	video(`{"prompt":"慢慢推近","model":"pixverse-v7","frames":true,"durationSeconds":5}`, file{"image/png", "F"})
	if body := up.bodies["POST /openapi/v2/video/img/generate"]; body["img_id"] != 11.0 || body["aspect_ratio"] != nil {
		t.Fatal(body)
	}
	// Done: the length charged is the output plus the reference clips rounded up. Moderation is a failed task.
	// start() points every gateway at the test server.
	if state, bad := (&service{config: &Config{Keys: map[string]string{"pixverse": "pv-key"}}, http: http.DefaultClient}).pixversePoll(context.Background(), "7"); bad != nil ||
		state.State != "succeeded" || state.URL != "https://cdn.test/p.mp4" || state.seconds != 10 {
		t.Fatal(state, bad)
	}
	req, _ := http.NewRequest("GET", api.URL+"/v1/videos/pixverse:8", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	res, _ := http.DefaultClient.Do(req)
	data, _ := io.ReadAll(res.Body)
	if !strings.Contains(string(data), `"state":"failed"`) || !strings.Contains(string(data), "内容审核") {
		t.Fatal(string(data))
	}
	// What it cannot do is refused before anything is paid.
	for _, request := range []string{
		`{"prompt":"x","model":"pixverse-v7","durationSeconds":-1}`,
		`{"prompt":"x","model":"pixverse-v7","durationSeconds":5,"frames":true,"aspectRatio":"16:9"}`,
	} {
		if status, _ := post(t, api.URL+"/v1/videos", request, file{"image/png", "F"}); status != 400 {
			t.Error(request, status)
		}
	}
	if status, _ := post(t, api.URL+"/v1/videos", `{"prompt":"x","model":"pixverse-v7","durationSeconds":5,"aspectRatio":"auto"}`); status != 400 {
		t.Error("text to video with auto shape", status)
	}
	if status, _ := post(t, api.URL+"/v1/videos", `{"prompt":"x","model":"pixverse-v7","durationSeconds":5,"frames":true}`, file{"image/png", "F"}, file{"image/png", "L"}); status != 400 {
		t.Error("a last frame", status)
	}
}

func TestPixVerseErrors(t *testing.T) {
	for code, want := range map[int]string{500054: "failed:内容审核", 500044: "limited:繁忙", 500090: "failed:余额不足", 10005: "failed:密钥无效", 123: "failed:未接受"} {
		bad := pixverseFailure(code, "no")
		if got := bad.Kind + ":"; !strings.HasPrefix(want, got) || !strings.Contains(bad.Message, strings.SplitN(want, ":", 2)[1]) || !strings.Contains(bad.Detail, "no") {
			t.Errorf("%d: %+v", code, bad)
		}
	}
}

func TestPixVerseHoldsReferenceClips(t *testing.T) {
	m, _ := (&service{config: &Config{Keys: map[string]string{"pixverse": "k"}}}).find("video", "pixverse-v7")
	c := &Config{Prices: Prices{"pixverse-v7": {"720p": 32}}}
	plain := videoRequest{model: m, Resolution: "720p", DurationSeconds: 5}
	clips := videoRequest{model: m, Resolution: "720p", DurationSeconds: 5, withClips: true}
	if n, _ := c.price(plain.bill()); n != 160 {
		t.Error(n)
	}
	if n, _ := c.price(clips.bill()); n != 32*35 {
		t.Error("reference clips may add up to 30 seconds", n)
	}
}

func TestPreferredGateway(t *testing.T) {
	m, _ := (&service{config: &Config{}}).find("image", "")
	c := &Config{Clients: []Client{{Name: "desktop", Token: token}}, Keys: map[string]string{"ppio": "k", "novita": "k"}, Prefer: map[string]string{"nano-banana-2": "ppio"}}
	c.Image.Provider = "novita"
	for _, model := range models {
		if model.ID == "nano-banana-2" {
			m = model
		}
	}
	if c.provider(m) != "ppio" {
		t.Fatal(c.provider(m))
	}
	c.Prefer = map[string]string{"nano-banana-2": "pixverse"}
	if err := c.validate(); err == nil || !strings.Contains(err.Error(), "prefer") {
		t.Fatal("a gateway without the model must be refused", err)
	}
}

// PixVerse V7 is the default video model where there is a key for it; without one the backup, Seedance 2.0.
func TestDefaultVideoFollowsKeys(t *testing.T) {
	without := &service{config: &Config{Keys: map[string]string{"ppio": "k"}}}
	without.config.Video.Provider = "ppio"
	if m, bad := without.find("video", ""); bad != nil || m.ID != "seedance-2.0" {
		t.Fatal(m.ID, bad)
	}
	with := &service{config: &Config{Keys: map[string]string{"ppio": "k", "pixverse": "k"}}}
	with.config.Video.Provider = "ppio"
	if m, bad := with.find("video", ""); bad != nil || m.ID != "pixverse-v7" {
		t.Fatal(m.ID, bad)
	}
	only := &service{config: &Config{Keys: map[string]string{"volcengine": "k"}, Hidden: []string{"seedance-2.0"}}}
	if m, bad := only.find("video", ""); bad != nil || m.ID != "seedance-2.6" {
		t.Fatal("neither offered: the first one that is", m.ID, bad)
	}
	if _, bad := (&service{config: &Config{}}).find("video", ""); bad == nil {
		t.Fatal("nothing offered")
	}
}
