package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

const token = "test-token-0123456789-abcdef"

type upstream struct {
	mu       sync.Mutex
	calls    []string
	bodies   map[string]map[string]any
	respond  func(w http.ResponseWriter, r *http.Request) bool
	objects  map[string]string
	attempts int
}

func start(t *testing.T, change func(*Config)) (*httptest.Server, *upstream) {
	up := &upstream{bodies: map[string]map[string]any{}, objects: map[string]string{}}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		data, _ := io.ReadAll(r.Body)
		up.mu.Lock()
		defer up.mu.Unlock()
		name := r.Method + " " + r.URL.Path
		if action := r.URL.Query().Get("Action"); action != "" {
			name = action
		}
		up.calls = append(up.calls, name)
		var body map[string]any
		if json.Unmarshal(data, &body) == nil {
			up.bodies[name] = body
		}
		r.Body = io.NopCloser(bytes.NewReader(data)) // read again by respond
		if up.respond != nil && up.respond(w, r) {
			return
		}
		switch {
		case strings.HasPrefix(r.URL.Path, "/refs/"):
			if r.Header.Get("Authorization") != "" {
				t.Error("gateway key sent to storage")
			}
			if r.Method == "PUT" {
				up.objects[r.URL.Path] = string(data)
			} else {
				delete(up.objects, r.URL.Path)
			}
		case r.Header.Get("Authorization") != "Bearer provider-key":
			w.WriteHeader(401)
		case name == "CreateAsset":
			io.WriteString(w, `{"Result":{"Id":"asset-1"}}`)
		case name == "GetAsset":
			io.WriteString(w, `{"Result":{"Status":"Active"}}`)
		case r.URL.Path == "/api/v3/contents/generations":
			io.WriteString(w, `{"content":{"audios":[{"url":"https://cdn.test/a.mp3"}],"subtitles":[{"format":"srt","url":"https://cdn.test/a.srt"}]}}`)
		case strings.Contains(r.URL.Path, "gemini"):
			io.WriteString(w, `{"candidates":[{"content":{"parts":[{"thought":true,"inlineData":{"mimeType":"image/png","data":"AAAA"}},{"inlineData":{"mimeType":"image/png","data":"aW1hZ2U="}}]}}]}`)
		case r.Method == "POST":
			io.WriteString(w, `{"id":"cgt-1"}`)
		default:
			io.WriteString(w, `{"status":"succeeded","content":{"video_url":"https://cdn.test/v.mp4","last_frame_url":"https://cdn.test/l.png"}}`)
		}
	}))
	t.Cleanup(server.Close)
	saved := routes
	routes = map[string]route{}
	for name, r := range saved {
		r.origin = server.URL
		routes[name] = r
	}
	t.Cleanup(func() { routes = saved })
	config := &Config{Clients: []Client{{Name: "desktop", Token: token}}, Keys: map[string]string{"ppio": "provider-key", "novita": "provider-key", "volcengine": "provider-key"},
		Storage: Storage{"account", "id", "secret", "refs"}}
	if change != nil {
		change(config)
	}
	if err := config.validate(); err != nil {
		t.Fatal(err)
	}
	s := newService(config)
	s.bucket.origin, s.pollInterval = server.URL, time.Millisecond
	api := httptest.NewServer(s.handler())
	t.Cleanup(api.Close)
	return api, up
}

type file struct{ mime, data string }

func post(t *testing.T, url, request string, files ...file) (int, []map[string]any) {
	t.Helper()
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	form.WriteField("request", request)
	for _, f := range files {
		part, _ := form.CreatePart(textproto.MIMEHeader{"Content-Disposition": {`form-data; name="reference"; filename="x"`}, "Content-Type": {f.mime}})
		io.WriteString(part, f.data)
	}
	form.Close()
	req, _ := http.NewRequest("POST", url, &body)
	req.Header.Set("Content-Type", form.FormDataContentType())
	req.Header.Set("Authorization", "Bearer "+token)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	data, _ := io.ReadAll(res.Body)
	var lines []map[string]any
	for _, text := range strings.Split(string(data), "\n") {
		if strings.TrimSpace(text) == "" {
			continue
		}
		var line map[string]any
		if json.Unmarshal([]byte(text), &line) != nil {
			t.Fatalf("not JSON: %s", text)
		}
		lines = append(lines, line)
	}
	return res.StatusCode, lines
}

func TestImage(t *testing.T) {
	heartbeat = time.Millisecond
	api, up := start(t, nil)
	status, lines := post(t, api.URL+"/v1/images", `{"prompt":"lake","aspectRatio":"auto","imageSize":"512","thinking":true,"search":true}`, file{"image/png", "ref"})
	last := lines[len(lines)-1]
	data, _ := base64.StdEncoding.DecodeString(last["data"].(string))
	if status != 200 || string(data) != "image" || last["mime"] != "image/png" {
		t.Fatal(status, lines)
	}
	text, _ := json.Marshal(up.bodies["POST /v3/gemini-image/v1beta1/models/gemini-3.1-flash-image:generateContent"])
	for _, want := range []string{`"imageConfig":{"imageSize":"512"}`, `"thinkingLevel":"HIGH"`, `"tools":[{"googleSearch":{}}]`, `"data":"cmVm"`} {
		if !strings.Contains(string(text), want) {
			t.Fatal(want, string(text))
		}
	}
}

func TestVideoReferencesAreTemporary(t *testing.T) {
	api, up := start(t, nil)
	status, lines := post(t, api.URL+"/v1/videos", `{"prompt":"move","durationSeconds":5,"generateAudio":false}`, file{"image/png", "a"}, file{"audio/mpeg", "b"})
	if status != 200 || lines[len(lines)-1]["id"] != "ppio:cgt-1" || lines[0]["phase"] == nil {
		t.Fatal(status, lines)
	}
	if len(up.objects) != 0 {
		t.Fatal("temporary objects remain", up.objects)
	}
	body := up.bodies["POST "+routes["ppio"].tasks]
	text, _ := json.Marshal(body)
	if body["generate_audio"] != false || body["model"] != "doubao-seedance-2-0-260128" || !strings.Contains(string(text), `"role":"reference_audio"`) || strings.Contains(string(text), "X-Amz") {
		t.Fatal(string(text))
	}
	last := up.calls[len(up.calls)-1]
	if last != "POST "+routes["ppio"].tasks {
		t.Fatal("cleanup must finish before the paid request", up.calls)
	}
	req, _ := http.NewRequest("GET", api.URL+"/v1/videos/novita:cgt-1", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	res, _ := http.DefaultClient.Do(req)
	data, _ := io.ReadAll(res.Body)
	if !strings.Contains(string(data), `"url":"https://cdn.test/v.mp4","lastFrameUrl":"https://cdn.test/l.png"`) || !strings.Contains(up.calls[len(up.calls)-1], routes["novita"].tasks) {
		t.Fatal(string(data), up.calls)
	}
}

func TestPaidRequestsAreNeverRepeated(t *testing.T) {
	api, up := start(t, nil)
	code, header := 500, ""
	up.respond = func(w http.ResponseWriter, _ *http.Request) bool {
		up.attempts++
		if header != "" {
			w.Header().Set("Retry-After", header)
		}
		w.WriteHeader(code)
		io.WriteString(w, `{"message":"secret https://signed.test/?X=1"}`)
		return true
	}
	failure := func(lines []map[string]any) map[string]any { return lines[len(lines)-1]["error"].(map[string]any) }
	_, lines := post(t, api.URL+"/v1/videos", `{"prompt":"x","durationSeconds":5}`)
	if bad := failure(lines); bad["uncertain"] != true || bad["kind"] != "failed" || strings.Contains(bad["message"].(string), "secret") || up.attempts != 1 {
		t.Fatal(lines, up.attempts)
	}
	code, header = 429, "7"
	_, lines = post(t, api.URL+"/v1/images", `{"prompt":"x"}`)
	if bad := failure(lines); bad["kind"] != "limited" || bad["retryAfterMs"] != 7000.0 || bad["uncertain"] != nil || up.attempts != 2 {
		t.Fatal(lines, up.attempts)
	}
	code = 400
	_, lines = post(t, api.URL+"/v1/images", `{"prompt":"x"}`)
	if bad := failure(lines); bad["uncertain"] != nil {
		t.Fatal(lines)
	}
}

func TestRequestsAreCheckedBeforeBilling(t *testing.T) {
	api, up := start(t, func(c *Config) { c.Clients[0].DailyImages = 1 })
	for path, bodies := range map[string][]string{
		"/v1/images": {`{"prompt":""}`, `{"prompt":"x","imageSize":"9K"}`, `{"prompt":"x","unknown":1}`, `nope`},
		"/v1/videos": {`{"prompt":"x","durationSeconds":99}`, `{"prompt":"x"}`},
	} {
		for _, body := range bodies {
			if status, _ := post(t, api.URL+path, body); status != 400 {
				t.Error(path, body, status)
			}
		}
	}
	if status, _ := post(t, api.URL+"/v1/videos", `{"prompt":"x","durationSeconds":5}`, file{"audio/mpeg", "b"}); status != 400 {
		t.Error("audio alone", status)
	}
	if status, _ := post(t, api.URL+"/v1/images", `{"prompt":"x"}`, file{"image/svg+xml", "b"}); status != 400 {
		t.Error("svg", status)
	}
	if len(up.calls) != 0 {
		t.Fatal(up.calls)
	}
	post(t, api.URL+"/v1/images", `{"prompt":"x"}`)
	if status, _ := post(t, api.URL+"/v1/images", `{"prompt":"x"}`); status != 403 {
		t.Error("daily limit", status)
	}
	for _, path := range []string{"/v1/capabilities", "/v1/videos/ppio:1"} {
		if res, _ := http.Get(api.URL + path); res.StatusCode != 401 {
			t.Error(path, res.StatusCode)
		}
	}
	if res, _ := http.Post(api.URL+"/v1/images", "text/plain", nil); res.StatusCode != 401 {
		t.Error(res.StatusCode)
	}
}

// The published AWS Signature Version 4 query example.
func TestPresign(t *testing.T) {
	at := time.Date(2013, 5, 24, 0, 0, 0, 0, time.UTC)
	got := presign("GET", "https://examplebucket.s3.amazonaws.com", "/test.txt", "us-east-1",
		Storage{AccessKeyID: "AKIAIOSFODNN7EXAMPLE", SecretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"}, 24*time.Hour, at)
	if !strings.HasSuffix(got, "X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404") {
		t.Fatal(got)
	}
}

func TestConfig(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.yaml")
	for text, ok := range map[string]bool{
		"clients: [{name: a, token: " + token + "}]\nkeys: {ppio: k}": true,
		"clients: []":                        false,
		"clients: [{name: a, token: short}]": false,
		"clients: [{name: a, token: " + token + "}]\nkey: {ppio: k}":                            false,
		"clients: [{name: a, token: " + token + "}]\nkeys: {openai: k}":                         false,
		"clients: [{name: a, token: " + token + "}]\nstorage: {bucket: b}":                      false,
		"clients: [{name: a, token: " + token + "}]\nvideo: {provider: other}":                  false,
		"clients: [{name: a, token: " + token + "}, {name: b, token: " + token + "}]\nkeys: {}": false,
	} {
		os.WriteFile(path, []byte(text), 0o600)
		if _, err := loadConfig(path); (err == nil) != ok {
			t.Error(text, err)
		}
	}
	if _, err := loadConfig("config.example.yaml"); err != nil && !strings.Contains(err.Error(), "token") {
		t.Error(err)
	}
}

func TestVideoOptionsAndReferenceReuse(t *testing.T) {
	api, up := start(t, func(c *Config) { c.AssetCache = filepath.Join(t.TempDir(), "assets.json") })
	send := func(files ...file) map[string]any {
		status, lines := post(t, api.URL+"/v1/videos", `{"prompt":"x","model":"seedance-2.0-fast","aspectRatio":"auto","resolution":"480p","durationSeconds":-1,"frames":true,"returnLastFrame":true}`, files...)
		if status != 200 || lines[len(lines)-1]["id"] == nil {
			t.Fatal(status, lines)
		}
		return up.bodies["POST "+routes["ppio"].tasks]
	}
	body := send(file{"image/png", "a"}, file{"image/png", "b"})
	text, _ := json.Marshal(body)
	for _, want := range []string{`"model":"doubao-seedance-2-0-fast-260128"`, `"ratio":"adaptive"`, `"duration":-1`, `"return_last_frame":true`} {
		if !strings.Contains(string(text), want) {
			t.Error(want, string(text))
		}
	}
	content := body["content"].([]any)
	if content[1].(map[string]any)["role"] != "first_frame" || content[2].(map[string]any)["role"] != "last_frame" {
		t.Error(content)
	}
	count := func(name string) (n int) {
		for _, call := range up.calls {
			if call == name {
				n++
			}
		}
		return
	}
	created := count("CreateAsset")
	send(file{"image/png", "a"}, file{"image/png", "b"})
	if created != 2 || count("CreateAsset") != 2 {
		t.Error("reviewed references should be reused", created, count("CreateAsset"))
	}
	// An asset that is no longer active is registered again.
	up.mu.Lock()
	asked := 0
	up.respond = func(w http.ResponseWriter, r *http.Request) bool {
		if r.URL.Query().Get("Action") != "GetAsset" {
			return false
		}
		asked++
		if asked == 1 {
			io.WriteString(w, `{"Result":{"Status":"Failed"}}`)
			return true
		}
		return false
	}
	up.mu.Unlock()
	send(file{"image/png", "a"})
	if count("CreateAsset") != 3 {
		t.Error(count("CreateAsset"))
	}
	if saved := newAssetCache(filepath.Join(t.TempDir(), "none")); len(saved.ids) != 0 {
		t.Error("unexpected cache")
	}
}

func TestAudio(t *testing.T) {
	api, up := start(t, nil)
	status, lines := post(t, api.URL+"/v1/audio", `{"prompt":"雨夜钢琴","format":"wav","speechRate":20,"subtitles":true}`, file{"video/mp4", "clip"}, file{"audio/mpeg", "voice"})
	last := lines[len(lines)-1]
	if status != 200 || last["url"] != "https://cdn.test/a.mp3" || last["subtitlesUrl"] != "https://cdn.test/a.srt" {
		t.Fatal(status, lines)
	}
	text, _ := json.Marshal(up.bodies["POST /api/v3/contents/generations"])
	for _, want := range []string{`"model":"doubao-seed-audio-1-5-261128"`, `"output_format":"wav"`, `"speech_rate":20`, `"role":"reference_video"`, `data:audio/mp3;base64,dm9pY2U=`, `"include":["subtitles.srt"]`} {
		if !strings.Contains(string(text), want) {
			t.Error(want, string(text))
		}
	}
	if len(up.objects) != 0 {
		t.Error("temporary video remains", up.objects)
	}
	for _, files := range [][]file{{{"image/png", "a"}, {"audio/mpeg", "b"}}, {{"video/mp4", "a"}, {"video/mp4", "b"}}} {
		if status, _ := post(t, api.URL+"/v1/audio", `{"prompt":"x"}`, files...); status != 400 {
			t.Error(status)
		}
	}
	if status, _ := post(t, api.URL+"/v1/audio", `{"prompt":"x","format":"flac"}`); status != 400 {
		t.Error(status)
	}
}

func TestRejectionIsExplained(t *testing.T) {
	api, up := start(t, nil)
	up.respond = func(w http.ResponseWriter, r *http.Request) bool {
		if r.Method == "GET" {
			io.WriteString(w, `{"status":"failed","error":{"code":"OutputVideoSensitiveContentDetected","message":"secret"}}`)
			return true
		}
		w.WriteHeader(400)
		io.WriteString(w, `{"error":{"code":"InputTextSensitiveContentDetected","message":"secret"}}`)
		return true
	}
	_, lines := post(t, api.URL+"/v1/videos", `{"prompt":"x","durationSeconds":4}`)
	if bad := lines[len(lines)-1]["error"].(map[string]any); !strings.Contains(bad["message"].(string), "内容审核") || bad["uncertain"] != nil {
		t.Error(lines)
	}
	req, _ := http.NewRequest("GET", api.URL+"/v1/videos/ppio:x", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	res, _ := http.DefaultClient.Do(req)
	data, _ := io.ReadAll(res.Body)
	// The advice, and the provider's own code and words for whoever needs to look closer.
	if !strings.Contains(string(data), "生成结果未通过") || !strings.Contains(string(data), `"detail":"failed OutputVideoSensitiveContentDetected: secret"`) {
		t.Error(string(data))
	}
}

func TestOfferedModelsFollowKeys(t *testing.T) {
	api, _ := start(t, func(c *Config) { c.Video.Provider = "novita"; c.Keys = map[string]string{"novita": "provider-key"} })
	req, _ := http.NewRequest("GET", api.URL+"/v1/capabilities", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	res, _ := http.DefaultClient.Do(req)
	data, _ := io.ReadAll(res.Body)
	if !strings.Contains(string(data), `"models":["seedance-2.0","seedance-2.0-fast"]`) || !strings.Contains(string(data), `"audio":false`) {
		t.Error(string(data))
	}
	if status, _ := post(t, api.URL+"/v1/videos", `{"prompt":"x","durationSeconds":5,"model":"seedance-2.0-mini"}`); status != 400 {
		t.Error("mini is not offered by novita", status)
	}
}

func TestNewerSeedanceModels(t *testing.T) {
	api, up := start(t, nil)
	video := func(request string, files ...file) (int, map[string]any) {
		t.Helper()
		status, lines := post(t, api.URL+"/v1/videos", request, files...)
		return status, lines[len(lines)-1]
	}
	const ark, ppio = "POST /api/v3/contents/generations/tasks", "POST /v3/bytedance-cn/metered/contents/generations/tasks"

	// The configured gateway keeps the models it has. Ark serves the rest.
	if _, last := video(`{"prompt":"x","model":"seedance-2.5","durationSeconds":30,"aspectRatio":"16:9"}`, file{"video/mp4", "clip"}); last["id"] != "ppio:cgt-1" {
		t.Fatal(last)
	}
	if body := up.bodies[ppio]; body["model"] != "doubao-seedance-2-5-260628" || body["omni_reference_task_type"] != "reference" || body["duration"] != 30.0 {
		t.Fatal(body)
	}
	_, last := video(`{"prompt":"x","model":"seedance-2.6","durationSeconds":-1,"aspectRatio":"auto"}`, file{"image/png", "picture"}, file{"video/mp4", "clip"}, file{"audio/mpeg", "sound"})
	if last["id"] != "volcengine:cgt-1" {
		t.Fatal(last)
	}
	body := up.bodies[ark]
	links := []string{}
	for _, part := range body["content"].([]any)[1:] {
		part := part.(map[string]any)
		links = append(links, part[part["type"].(string)].(map[string]any)["url"].(string))
	}
	// An adaptive shape leaves the task to the model, so the prompt may ask for an edit.
	if _, pinned := body["omni_reference_task_type"]; pinned || body["ratio"] != "adaptive" || body["model"] != "doubao-seedance-2-6-261215" ||
		links[0] != "data:image/png;base64,cGljdHVyZQ==" || !strings.Contains(links[1], "X-Amz-Expires=86400") || !strings.HasPrefix(links[2], "data:audio/mp3;base64,") {
		t.Fatal(body)
	}
	// A queued task may read the clip late. It goes away once the task has ended.
	if len(up.objects) != 1 {
		t.Fatal(up.objects)
	}
	req, _ := http.NewRequest("GET", api.URL+"/v1/videos/volcengine:cgt-1", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	res, err := http.DefaultClient.Do(req)
	if err != nil || res.StatusCode != 200 || len(up.objects) != 0 {
		t.Fatal(err, res.StatusCode, up.objects)
	}
	res.Body.Close()

	// Frames follow the first picture, and sound alone is enough.
	if _, last := video(`{"prompt":"x","model":"seedance-2.6-flash","durationSeconds":8,"frames":true}`, file{"image/png", "a"}); last["id"] == nil || up.bodies[ark]["ratio"] != "adaptive" {
		t.Fatal(last, up.bodies[ark])
	}
	if _, last := video(`{"prompt":"x","model":"seedance-2.5-flash","durationSeconds":8}`, file{"audio/mpeg", "a"}); last["id"] == nil {
		t.Fatal(last)
	}
	calls := len(up.calls)
	for _, request := range []string{
		`{"prompt":"x","model":"seedance-2.6","durationSeconds":8,"resolution":"480p"}`,
		`{"prompt":"x","model":"seedance-2.6","durationSeconds":31}`,
		`{"prompt":"x","model":"seedance-2.0","durationSeconds":16}`,
		`{"prompt":"x","model":"seedance-2.6","durationSeconds":8,"frames":true,"aspectRatio":"16:9"}`,
	} {
		if status, last := video(request, file{"image/png", "a"}); status != 400 {
			t.Fatal(request, status, last)
		}
	}
	if status, _ := video(`{"prompt":"x","durationSeconds":8}`, file{"audio/mpeg", "a"}); status != 400 || len(up.calls) != calls {
		t.Fatal(status, up.calls[calls:])
	}
}

func TestLinkedReferencesAreRemovedWhenRejected(t *testing.T) {
	api, up := start(t, func(c *Config) { c.Video.Provider = "volcengine" })
	up.respond = func(w http.ResponseWriter, r *http.Request) bool {
		if r.Method != "POST" {
			return false
		}
		w.WriteHeader(400)
		io.WriteString(w, `{"error":{"code":"InvalidParameter.TaskTypeConstraint","message":"see https://signed.example/x?X-Amz-Signature=secret"}}`)
		return true
	}
	_, lines := post(t, api.URL+"/v1/videos", `{"prompt":"x","durationSeconds":8}`, file{"video/mp4", "clip"})
	text, _ := json.Marshal(lines)
	// The advice and the provider's own words both come back, without the signed link.
	if !strings.Contains(string(text), "自适应") || !strings.Contains(string(text), `"detail":"HTTP 400 InvalidParameter.TaskTypeConstraint: see [link]"`) ||
		strings.Contains(string(text), "secret") || len(up.objects) != 0 {
		t.Fatal(string(text), up.objects)
	}
}

func TestKeyLimitedToAudio(t *testing.T) {
	api, _ := start(t, func(c *Config) {
		c.Video.Provider = "ppio"
		c.Keys = map[string]string{"ppio": "provider-key", "volcengine": "ark-key"}
		c.Only = map[string][]string{"volcengine": {"audio"}}
	})
	req, _ := http.NewRequest("GET", api.URL+"/v1/capabilities", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	res, _ := http.DefaultClient.Do(req)
	data, _ := io.ReadAll(res.Body)
	// PPIO keeps its videos, Ark only pays for audio: no Seedance that only Ark has.
	if !strings.Contains(string(data), `"audio":true`) || !strings.Contains(string(data), `"seed-audio-1.5"`) ||
		strings.Contains(string(data), `"seedance-2.6"`) || strings.Contains(string(data), `"seedance-2.5-flash"`) || !strings.Contains(string(data), `"seedance-2.5"`) {
		t.Error(string(data))
	}
	if status, _ := post(t, api.URL+"/v1/videos", `{"prompt":"x","durationSeconds":5,"model":"seedance-2.6"}`); status != 400 {
		t.Error("seedance-2.6 must not reach Ark", status)
	}
}

func TestOnlyNamesKnownProvidersAndKinds(t *testing.T) {
	base := func() *Config {
		c := &Config{Clients: []Client{{Name: "a", Token: strings.Repeat("t", 32)}}, Keys: map[string]string{"volcengine": ""}}
		return c
	}
	c := base()
	c.Only = map[string][]string{"volcano": {"audio"}}
	if err := c.validate(); err == nil || !strings.Contains(err.Error(), "only.volcano") {
		t.Error(err)
	}
	c = base()
	c.Only = map[string][]string{"volcengine": {"music"}}
	if err := c.validate(); err == nil || !strings.Contains(err.Error(), "image、video、audio") {
		t.Error(err)
	}
}

func TestProviderDetail(t *testing.T) {
	for _, c := range []struct {
		status int
		body   string
		want   string
	}{
		{400, `{"error":{"code":"InvalidParameter.ReferenceAudioNoSpeech","message":"Reference audio without speech is not supported."}}`, "HTTP 400 InvalidParameter.ReferenceAudioNoSpeech: Reference audio without speech is not supported."},
		{429, `{"ResponseMetadata":{"Error":{"Code":"QuotaSharedPoolExceeded","Message":"Asset quota exceeded"}}}`, "HTTP 429 QuotaSharedPoolExceeded: Asset quota exceeded"},
		{500, `upstream down`, "HTTP 500 upstream down"},
	} {
		if got := upstreamDetail(c.status, []byte(c.body)); got != c.want {
			t.Errorf("%q, want %q", got, c.want)
		}
	}
	if got := providerDetail(strings.Repeat("长", 1000)); len(got) > 2010 || !strings.HasSuffix(got, "…") {
		t.Error(len(got))
	}
}

func TestUsedUpQuotaIsNotARateLimit(t *testing.T) {
	api, up := start(t, func(c *Config) { c.Video.Provider = "volcengine" })
	up.respond = func(w http.ResponseWriter, r *http.Request) bool {
		if r.Method != "POST" {
			return false
		}
		w.WriteHeader(429)
		io.WriteString(w, `{"error":{"code":"QuotaExceeded","message":"quota of this account is used up"}}`)
		return true
	}
	status, lines := post(t, api.URL+"/v1/videos", `{"prompt":"x","durationSeconds":8}`)
	text, _ := json.Marshal(lines)
	if !strings.Contains(string(text), `"kind":"failed"`) || !strings.Contains(string(text), "额度已用完") || !strings.Contains(string(text), "QuotaExceeded: quota of this account is used up") {
		t.Fatal(status, string(text))
	}
}

func TestHiddenModelsAreNotOffered(t *testing.T) {
	api, _ := start(t, func(c *Config) {
		c.Video.Provider = "volcengine"
		c.Hidden = []string{"seedance-2.6", "seedance-2.6-flash"}
	})
	req, _ := http.NewRequest("GET", api.URL+"/v1/capabilities", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	res, _ := http.DefaultClient.Do(req)
	data, _ := io.ReadAll(res.Body)
	if strings.Contains(string(data), `"seedance-2.6`) || !strings.Contains(string(data), `"seedance-2.5-flash"`) {
		t.Error(string(data))
	}
	c := &Config{Clients: []Client{{Name: "a", Token: strings.Repeat("t", 32)}}, Hidden: []string{"seedance-9"}}
	if err := c.validate(); err == nil || !strings.Contains(err.Error(), "seedance-9") {
		t.Error(err)
	}
}
