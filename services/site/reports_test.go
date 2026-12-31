package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

const install = "0f8fad5b-d9cb-469f-a165-70867728950e"

func reportSite(t *testing.T, quota http.HandlerFunc) (*Server, func(method, path, body string) (int, string)) {
	t.Helper()
	center := httptest.NewServer(quota)
	t.Cleanup(center.Close)
	s := &Server{Prefix: "/canvas/api", Quota: &Quota{Base: center.URL, Secret: "app-secret", Client: center.Client()}}
	s.Reports = &reporter{quota: s.Quota, every: time.Hour}
	h := s.Handler()
	return s, func(method, path, body string) (int, string) {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(method, "/canvas/api"+path, strings.NewReader(body)))
		return w.Code, w.Body.String()
	}
}

func TestReportsReachTheQuotaCenterWithoutAnythingElse(t *testing.T) {
	var got []Report
	var auth string
	s, call := reportSite(t, func(w http.ResponseWriter, r *http.Request) {
		var in struct{ Reports []Report }
		raw, _ := io.ReadAll(r.Body)
		json.Unmarshal(raw, &in)
		got, auth = append(got, in.Reports...), r.Header.Get("Authorization")
		w.Write([]byte(`{"added":1}`))
	})
	body := `{"install":"` + install + `","version":"0.1.14","os":"mac","user":"a@b.cn","reports":[
		{"id":"11111111-1111-4111-8111-111111111111","name":"app_open"},
		{"id":"22222222-2222-4222-8222-222222222222","name":"generation_end","at":5,"props":{"kind":"video","model":"seedance-2.0","result":"ok"},"value":90},
		{"id":"33333333-3333-4333-8333-333333333333","name":"generation_end","props":{"kind":"video","model":"seedance-2.0","result":"ok","prompt":"海边的灯塔"}},
		{"id":"44444444-4444-4444-8444-444444444444","name":"generation_start","props":{"kind":"image","model":"/Users/someone/Desktop"}},
		{"id":"55555555-5555-4555-8555-555555555555","name":"download"}]}`
	if code, out := call("POST", "/device/reports", body); code != 200 || !strings.Contains(out, `"taken":2`) {
		t.Fatal(code, out)
	}
	if code, _ := call("GET", "/download/mac?v=0.1.13", ""); code != 302 {
		t.Fatal(code)
	}
	call("HEAD", "/download/mac?v=0.1.13", "")
	call("GET", "/download/linux?v=0.1.13", "")
	s.Reports.send(context.Background())
	if len(got) != 3 || auth != "Bearer app-secret" {
		t.Fatalf("%+v", got)
	}
	if got[0].Install != install || got[1].Value != 90 || got[1].Version != "0.1.14" || got[1].OS != "mac" {
		t.Fatalf("%+v", got)
	}
	if d := got[2]; d.Name != "download" || d.OS != "mac" || d.Version != "0.1.13" || d.Install != "" {
		t.Fatalf("%+v", d)
	}
}

func TestReportsWaitWhileTheQuotaCenterIsAway(t *testing.T) {
	status, seen := 502, 0
	s, call := reportSite(t, func(w http.ResponseWriter, r *http.Request) { seen++; w.WriteHeader(status) })
	call("GET", "/download/mac?v=0.1.13", "")
	s.Reports.send(context.Background())
	if len(s.Reports.waiting) != 1 {
		t.Fatal("a report was lost")
	}
	// Without the scope it never takes them: they must not pile up.
	status = 403
	s.Reports.send(context.Background())
	if len(s.Reports.waiting) != 0 || seen != 2 {
		t.Fatal(len(s.Reports.waiting), seen)
	}
	for range reportsKept + 10 {
		s.Reports.download("mac", "0.1.13")
	}
	if len(s.Reports.waiting) != reportsKept {
		t.Fatal("more is kept than there is room for")
	}
}

func TestReportsAreRefused(t *testing.T) {
	s, call := reportSite(t, func(w http.ResponseWriter, r *http.Request) {})
	one := `"reports":[{"id":"11111111-1111-4111-8111-111111111111","name":"app_open"}]`
	for _, body := range []string{"", "{}", `{"install":"zhang-san","version":"0.1.14","os":"mac",` + one + `}`,
		`{"install":"` + install + `","version":"0.1.14 (Zhang)","os":"mac",` + one + `}`, `{"install":"` + install + `","version":"0.1.14","os":"mac","reports":[]}`} {
		if code, _ := call("POST", "/device/reports", body); code != 400 {
			t.Errorf("%s: %d", body, code)
		}
	}
	s.Reports = nil
	if code, _ := call("POST", "/device/reports", `{"install":"`+install+`","version":"0.1.14","os":"mac",`+one+`}`); code != 404 {
		t.Fatal("reports are taken while they are off")
	}
	if code, _ := call("GET", "/download/mac?v=0.1.13", ""); code != 302 {
		t.Fatal("downloads need no statistics")
	}
}

func TestReportsAreLimited(t *testing.T) {
	_, call := reportSite(t, func(w http.ResponseWriter, r *http.Request) {})
	body := `{"install":"` + install + `","version":"0.1.14","os":"mac","reports":[{"id":"11111111-1111-4111-8111-111111111111","name":"app_open"}]}`
	last := 0
	for range 61 {
		last, _ = call("POST", "/device/reports", body)
	}
	if last != 429 {
		t.Fatal(last)
	}
}
