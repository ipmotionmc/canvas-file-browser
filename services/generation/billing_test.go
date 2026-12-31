package main

import (
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakeSite is the website backend's media routes: two users, 100 credits for the first.
type fakeSite struct {
	mu    sync.Mutex
	calls []map[string]any
	paths []string
}

const (
	alice = "bd_" + "a123456789012345678901234567890123456789012345678901234567890123"
	bob   = "bd_" + "b123456789012345678901234567890123456789012345678901234567890123"
)

func (f *fakeSite) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if r.Header.Get("Authorization") != "Bearer "+strings.Repeat("s", 40) {
		w.WriteHeader(401)
		return
	}
	var in map[string]any
	json.NewDecoder(r.Body).Decode(&in)
	path := strings.TrimPrefix(r.URL.Path, "/canvas/api/internal/media/")
	f.calls, f.paths = append(f.calls, in), append(f.paths, path)
	device, _ := in["device_token"].(string)
	user := map[string]string{alice: "u_alice", bob: "u_bob"}[device]
	switch path {
	case "hold":
		if user == "" {
			w.WriteHeader(401)
			return
		}
		if in["amount"].(float64) > 100 {
			w.WriteHeader(402)
			io.WriteString(w, `{"error":{"code":"insufficient_media_credits","detail":{"available":100}}}`)
			return
		}
		json.NewEncoder(w).Encode(map[string]any{"charge": map[string]string{"id": "mc_" + time.Now().Format("150405.000000")}, "user": map[string]string{"id": user}})
	case "whoami":
		json.NewEncoder(w).Encode(map[string]any{"user": map[string]string{"id": user}})
	default:
		io.WriteString(w, `{"charge":{}}`)
	}
}

func (f *fakeSite) wait(t *testing.T, path string, n int) map[string]any {
	t.Helper()
	for i := 0; i < 200; i++ {
		f.mu.Lock()
		count := 0
		for j, p := range f.paths {
			if p == path {
				count++
				if count == n {
					call := f.calls[j]
					f.mu.Unlock()
					return call
				}
			}
		}
		f.mu.Unlock()
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("no %s #%d: %v", path, n, f.paths)
	return nil
}

func send(t *testing.T, url, auth, request string) (int, map[string]any) {
	t.Helper()
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	form.WriteField("request", request)
	form.Close()
	req, _ := http.NewRequest("POST", url, &body)
	req.Header.Set("Content-Type", form.FormDataContentType())
	req.Header.Set("Authorization", "Bearer "+auth)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	data, _ := io.ReadAll(res.Body)
	var last map[string]any
	for _, text := range strings.Split(string(data), "\n") {
		if strings.TrimSpace(text) != "" {
			json.Unmarshal([]byte(text), &last)
		}
	}
	return res.StatusCode, last
}

func TestSignedInUsersPayWithMediaCredits(t *testing.T) {
	heartbeat = time.Millisecond
	fs := &fakeSite{}
	siteServer := httptest.NewServer(fs)
	defer siteServer.Close()
	ledger := filepath.Join(t.TempDir(), "ledger.json")
	api, up := start(t, func(c *Config) {
		c.Accounts = Accounts{URL: siteServer.URL + "/canvas/api", Token: strings.Repeat("s", 40), Ledger: ledger}
		c.Prices = Prices{"nano-banana-2": {"1K": 30}, "seedance-2.0": {"720p": 8}}
	})

	// A picture: held at its price, settled once the provider answered.
	status, last := send(t, api.URL+"/v1/images", alice, `{"prompt":"lake","imageSize":"1K"}`)
	if status != 200 || last["data"] == nil {
		t.Fatal(status, last)
	}
	if hold := fs.wait(t, "hold", 1); hold["amount"] != 30.0 || hold["kind"] != "image" || hold["model"] != "nano-banana-2" {
		t.Fatal(hold)
	}
	fs.wait(t, "settle", 1)

	// No price, no generation.
	if status, last := send(t, api.URL+"/v1/images", alice, `{"prompt":"lake","imageSize":"4K"}`); status != 400 || !strings.Contains(last["error"].(map[string]any)["message"].(string), "定价") {
		t.Fatal(status, last)
	}
	// Too few credits: refused before the provider is called.
	calls := len(up.calls)
	status, last = send(t, api.URL+"/v1/videos", alice, `{"prompt":"move","resolution":"720p","durationSeconds":15}`)
	if e := last["error"].(map[string]any); status != 402 || e["code"] != "insufficient_media_credits" || !strings.Contains(e["message"].(string), "120") {
		t.Fatal(status, last)
	}
	if len(up.calls) != calls {
		t.Fatal("the provider was called without credits")
	}
	// An unknown device token is not a service token.
	if status, _ := send(t, api.URL+"/v1/images", "bd_"+strings.Repeat("0", 64), `{"prompt":"lake","imageSize":"1K"}`); status != 401 {
		t.Fatal("unknown device:", status)
	}

	// A failed picture gives the credits back.
	up.respond = func(w http.ResponseWriter, r *http.Request) bool {
		if strings.Contains(r.URL.Path, "gemini") {
			w.WriteHeader(400)
			io.WriteString(w, `{"error":{"message":"bad"}}`)
			return true
		}
		return false
	}
	send(t, api.URL+"/v1/images", alice, `{"prompt":"lake","imageSize":"1K"}`)
	if release := fs.wait(t, "release", 1); release["charge_id"] == "" {
		t.Fatal(release)
	}

	// A video: held for 10 seconds, settled at the 5 the provider made, once, by its owner.
	up.respond = func(w http.ResponseWriter, r *http.Request) bool {
		if r.Method == "GET" && strings.Contains(r.URL.Path, "cgt-1") {
			io.WriteString(w, `{"status":"succeeded","duration":5,"content":{"video_url":"https://cdn.test/v.mp4"}}`)
			return true
		}
		return false
	}
	status, last = send(t, api.URL+"/v1/videos", alice, `{"prompt":"move","resolution":"720p","durationSeconds":10}`)
	if status != 200 || last["id"] != "ppio:cgt-1" {
		t.Fatal(status, last)
	}
	if hold := fs.wait(t, "hold", 5); hold["amount"] != 80.0 {
		t.Fatal(hold)
	}
	if newLedger(ledger).get("ppio:cgt-1") == nil {
		t.Fatal("the video's charge must survive a restart")
	}
	get := func(auth string) int {
		req, _ := http.NewRequest("GET", api.URL+"/v1/videos/ppio:cgt-1", nil)
		req.Header.Set("Authorization", "Bearer "+auth)
		res, _ := http.DefaultClient.Do(req)
		res.Body.Close()
		return res.StatusCode
	}
	if code := get(bob); code != 404 {
		t.Fatal("another user followed the task:", code)
	}
	if code := get(alice); code != 200 {
		t.Fatal(code)
	}
	if settle := fs.wait(t, "settle", 2); settle["amount"] != 40.0 {
		t.Fatal(settle)
	}
	if newLedger(ledger).get("ppio:cgt-1") != nil {
		t.Fatal("a settled task stays in the ledger")
	}
	// The service token still works as before, without credits.
	if status, _ := post(t, api.URL+"/v1/images", `{"prompt":"lake","imageSize":"4K"}`); status != 200 {
		t.Fatal("service token:", status)
	}
}

func TestAudioIsChargedForTheMinutesItRuns(t *testing.T) {
	heartbeat = time.Millisecond
	fs := &fakeSite{}
	siteServer := httptest.NewServer(fs)
	defer siteServer.Close()
	api, up := start(t, func(c *Config) {
		c.Accounts = Accounts{URL: siteServer.URL + "/canvas/api", Token: strings.Repeat("s", 40)}
		c.Prices = Prices{"seed-audio-1.5": {"text": 15, "video": 90}}
	})

	// Held at six minutes, settled at the 4.4 seconds Ark made, rounded up to a credit.
	up.respond = func(w http.ResponseWriter, r *http.Request) bool {
		if r.URL.Path == "/api/v3/contents/generations" {
			io.WriteString(w, `{"content":{"audios":[{"url":"https://cdn.test/a.mp3"}]},"usage":{"duration_ms":4405}}`)
			return true
		}
		return false
	}
	status, last := send(t, api.URL+"/v1/audio", alice, `{"prompt":"旁白：烽烟四起"}`)
	if status != 200 || last["url"] != "https://cdn.test/a.mp3" || last["durationMs"] != nil {
		t.Fatal(status, last)
	}
	if hold := fs.wait(t, "hold", 1); hold["amount"] != 90.0 || hold["kind"] != "audio" {
		t.Fatal(hold)
	}
	if settle := fs.wait(t, "settle", 1); settle["amount"] != 2.0 {
		t.Fatal(settle)
	}

	// Without a length the whole hold is charged: never less than Ark may bill.
	up.respond = nil
	if status, _ := send(t, api.URL+"/v1/audio", alice, `{"prompt":"旁白"}`); status != 200 {
		t.Fatal(status)
	}
	if settle := fs.wait(t, "settle", 2); settle["amount"] != nil {
		t.Fatal(settle)
	}

	// A reference video is priced on its own row.
	if b := (&audioRequest{withVideo: true}).bill(); b.size != "video" {
		t.Fatal(b)
	}
}

func TestAudioPriceIsPerMinute(t *testing.T) {
	c := Config{Clients: []Client{{Name: "desktop", Token: token}}, Keys: map[string]string{"volcengine": "provider-key"},
		Prices: Prices{"seed-audio-1.5": {"*": 20}}}
	if err := c.validate(); err == nil || !strings.Contains(err.Error(), "text 或 video") {
		t.Fatal(err)
	}
}

// The provider can only bill for what reached it: a connection that never came up gives the credits back,
// one that broke after the request was sent does not.
func TestOnlySentRequestsAreCharged(t *testing.T) {
	heartbeat = time.Millisecond
	fs := &fakeSite{}
	siteServer := httptest.NewServer(fs)
	defer siteServer.Close()
	api, up := start(t, func(c *Config) {
		c.Accounts = Accounts{URL: siteServer.URL + "/canvas/api", Token: strings.Repeat("s", 40)}
		c.Prices = Prices{"nano-banana-2": {"1K": 30}}
	})
	up.respond = func(w http.ResponseWriter, _ *http.Request) bool {
		conn, _, _ := w.(http.Hijacker).Hijack()
		conn.Close()
		return true
	}
	_, last := send(t, api.URL+"/v1/images", alice, `{"prompt":"x"}`)
	if bad := last["error"].(map[string]any); bad["uncertain"] != true {
		t.Fatal(last)
	}
	fs.wait(t, "settle", 1)

	// Accepts, then hangs up before TLS is done.
	broken, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer broken.Close()
	go func() {
		for {
			conn, err := broken.Accept()
			if err != nil {
				return
			}
			conn.Close()
		}
	}()
	for name, r := range routes {
		r.origin = "https://" + broken.Addr().String()
		routes[name] = r
	}
	_, last = send(t, api.URL+"/v1/images", alice, `{"prompt":"x"}`)
	bad := last["error"].(map[string]any)
	if bad["kind"] != "failed" || bad["uncertain"] != nil || !strings.Contains(bad["message"].(string), "没有发出") {
		t.Fatal(last)
	}
	fs.wait(t, "release", 1)
}
