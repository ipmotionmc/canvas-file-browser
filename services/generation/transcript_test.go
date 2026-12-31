package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

const spoken = `{"properties":{"original_duration_in_milliseconds":%D},"transcripts":[{"channel_id":0,"content_duration_in_milliseconds":61000,"text":"你好，世界。",
	"sentences":[{"begin_time":100,"end_time":1900,"text":"你好，世界。","sentence_id":1,"speaker_id":0,
	"words":[{"begin_time":100,"end_time":800,"text":"你好","punctuation":"，"},{"begin_time":900,"end_time":1900,"text":"世界","punctuation":"。"}]}]}]}`

// aliyun stands in for 百炼 and its temporary storage.
func aliyun(t *testing.T, up *upstream, origin func() string, duration string, task string) {
	polls := 0
	up.respond = func(w http.ResponseWriter, r *http.Request) bool {
		data, _ := io.ReadAll(r.Body)
		if strings.HasPrefix(r.URL.Path, "/oss") || strings.HasPrefix(r.URL.Path, "/result") {
			if r.Header.Get("Authorization") != "" {
				t.Error("the key left 百炼")
			}
		}
		switch r.URL.Path {
		case "/api/v1/uploads":
			if r.URL.Query().Get("model") != "paraformer-v2" || r.Header.Get("Authorization") != "Bearer ali-key" {
				t.Error("policy request", r.URL, r.Header)
			}
			io.WriteString(w, `{"data":{"upload_host":"`+origin()+`/oss","upload_dir":"dashscope-instant/x","oss_access_key_id":"id","signature":"sig","policy":"p","x_oss_object_acl":"private","x_oss_forbid_overwrite":"true"}}`)
		case "/oss":
			text := string(data)
			if r.ContentLength != int64(len(data)) || strings.Index(text, `name="key"`) > strings.Index(text, `name="file"`) || !strings.Contains(text, "RECORDING") {
				t.Error("upload form", r.ContentLength, text)
			}
		case "/api/v1/services/audio/asr/transcription":
			if r.Header.Get("X-DashScope-Async") != "enable" || r.Header.Get("X-DashScope-OssResourceResolve") != "enable" {
				t.Error("task headers", r.Header)
			}
			io.WriteString(w, `{"output":{"task_status":"PENDING","task_id":"t-1"}}`)
		case "/api/v1/tasks/t-1":
			if polls++; polls == 1 {
				w.WriteHeader(503) // asking again is free
			} else if polls == 2 {
				io.WriteString(w, `{"output":{"task_id":"t-1","task_status":"RUNNING"}}`)
			} else {
				io.WriteString(w, strings.ReplaceAll(task, "%O", origin()))
			}
		case "/result.json":
			io.WriteString(w, strings.ReplaceAll(spoken, "%D", duration))
		default:
			return false
		}
		return true
	}
}

const done = `{"output":{"task_id":"t-1","task_status":"SUCCEEDED","results":[{"transcription_url":"%O/result.json","subtask_status":"SUCCEEDED"}]},"usage":{"duration":61}}`

func startAliyun(t *testing.T, duration, task string, change func(*Config)) (*httptest.Server, *upstream) {
	heartbeat = time.Millisecond
	api, up := start(t, func(c *Config) {
		c.Keys["aliyun"] = "ali-key"
		if change != nil {
			change(c)
		}
	})
	origin := routes["aliyun"].origin
	aliyun(t, up, func() string { return origin }, duration, task)
	return api, up
}

func TestTranscript(t *testing.T) {
	api, up := startAliyun(t, "90000", done, nil)
	status, lines := post(t, api.URL+"/v1/transcripts", `{"seconds":90,"speakers":true}`, file{"audio/mp4", "RECORDING"})
	last := lines[len(lines)-1]
	if status != 200 || last["speechSeconds"] != 61.0 {
		t.Fatal(status, lines)
	}
	first := last["sentences"].([]any)[0].(map[string]any)
	if first["begin"] != 100.0 || first["text"] != "你好，世界。" || first["speaker"] != 0.0 || first["words"].([]any)[0].(map[string]any)["text"] != "你好，" {
		t.Fatal(first)
	}
	body := up.bodies["POST /api/v1/services/audio/asr/transcription"]
	link := body["input"].(map[string]any)["file_urls"].([]any)[0].(string)
	if !strings.HasPrefix(link, "oss://dashscope-instant/x/") || !strings.HasSuffix(link, ".m4a") || body["parameters"].(map[string]any)["diarization_enabled"] != true {
		t.Fatal(body)
	}

	for _, bad := range []string{`{"seconds":0}`, `{"seconds":43201}`, `{"seconds":5,"other":1}`} {
		if status, _ := post(t, api.URL+"/v1/transcripts", bad, file{"audio/mp4", "RECORDING"}); status != 400 {
			t.Fatal(bad, status)
		}
	}
	if status, _ := post(t, api.URL+"/v1/transcripts", `{"seconds":5}`, file{"video/mp4", "RECORDING"}); status != 400 {
		t.Fatal("a video must be turned into a recording first", status)
	}
}

func TestTranscriptFailures(t *testing.T) {
	message := func(task string) map[string]any {
		api, _ := startAliyun(t, "90000", task, nil)
		_, lines := post(t, api.URL+"/v1/transcripts", `{"seconds":90}`, file{"audio/mp4", "RECORDING"})
		return lines[len(lines)-1]["error"].(map[string]any)
	}
	if e := message(`{"output":{"task_status":"FAILED","code":"SUCCESS_WITH_NO_VALID_FRAGMENT","message":"x"}}`); !strings.Contains(e["message"].(string), "没有听到") || e["uncertain"] != nil {
		t.Fatal(e)
	}
	if e := message(`{"output":{"task_status":"SUCCEEDED","results":[{"subtask_status":"FAILED","code":"InvalidFile.DownloadFailed","message":"no"}]}}`); !strings.Contains(e["detail"].(string), "InvalidFile") {
		t.Fatal(e)
	}
	api, _ := start(t, nil)
	if status, _ := post(t, api.URL+"/v1/transcripts", `{"seconds":90}`, file{"audio/mp4", "RECORDING"}); status != 503 {
		t.Fatal("without a key:", status)
	}
}

func TestTranscriptIsPaidByTheMinuteSpoken(t *testing.T) {
	for _, c := range []struct {
		duration string
		settled  any
		text     bool
	}{{"600000", 3.0, true}, {"7200000", nil, false}} { // 61 of 600 seconds spoken; then a recording longer than it was said to be
		fs := &fakeSite{}
		siteServer := httptest.NewServer(fs)
		defer siteServer.Close()
		api, _ := startAliyun(t, c.duration, done, func(config *Config) {
			config.Accounts = Accounts{URL: siteServer.URL + "/canvas/api", Token: strings.Repeat("s", 40)}
			config.Prices = Prices{"paraformer-v2": {"text": 2}}
		})
		status, last := sendFile(t, api.URL+"/v1/transcripts", alice, `{"seconds":600}`, file{"audio/mp4", "RECORDING"})
		if status != 200 || (last["sentences"] != nil) != c.text {
			t.Fatal(status, last)
		}
		if hold := fs.wait(t, "hold", 1); hold["amount"] != 20.0 || hold["kind"] != "audio" || hold["model"] != "paraformer-v2" || !strings.HasPrefix(hold["title"].(string), "语音转文字") {
			t.Fatal(hold)
		}
		if settle := fs.wait(t, "settle", 1); settle["amount"] != c.settled {
			t.Fatal(settle)
		}
	}
	c := Config{Clients: []Client{{Name: "desktop", Token: token}}, Prices: Prices{"paraformer-v2": {"video": 1}}}
	if c.validate() == nil {
		t.Fatal("a price that is never used must be refused")
	}
}
