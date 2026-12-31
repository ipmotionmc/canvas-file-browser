package main

import (
	"context"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"bohu/site/stats"
)

const install = "0f8fad5b-d9cb-469f-a165-70867728950e"

func reportSite(t *testing.T) (*Server, func(method, path, body string) (int, string)) {
	t.Helper()
	counts, err := stats.Open(filepath.Join(t.TempDir(), "stats.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { counts.Close() })
	s := &Server{Prefix: "/canvas/api", Stats: counts}
	h := s.Handler()
	return s, func(method, path, body string) (int, string) {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(method, "/canvas/api"+path, strings.NewReader(body)))
		return w.Code, w.Body.String()
	}
}

func TestReportsAreCountedWithoutAnythingElse(t *testing.T) {
	s, call := reportSite(t)
	body := `{"install":"` + install + `","version":"0.1.14","os":"mac","user":"a@b.cn","reports":[
		{"id":"11111111-1111-4111-8111-111111111111","name":"app_open"},
		{"id":"22222222-2222-4222-8222-222222222222","name":"generation_end","props":{"kind":"video","model":"seedance-2.0","result":"ok"},"value":90},
		{"id":"33333333-3333-4333-8333-333333333333","name":"generation_end","props":{"kind":"video","model":"seedance-2.0","result":"ok","prompt":"海边的灯塔"}},
		{"id":"44444444-4444-4444-8444-444444444444","name":"generation_start","props":{"kind":"image","model":"/Users/someone/Desktop"}},
		{"id":"55555555-5555-4555-8555-555555555555","name":"download"}]}`
	// The second time it is the same request again, after its answer got lost.
	for range 2 {
		if code, out := call("POST", "/device/reports", body); code != 200 || !strings.Contains(out, `"taken":2`) {
			t.Fatal(code, out)
		}
	}
	if code, _ := call("GET", "/download/mac?v=0.1.13", ""); code != 302 {
		t.Fatal(code)
	}
	call("HEAD", "/download/mac?v=0.1.13", "")
	call("GET", "/download/linux?v=0.1.13", "")
	sum, err := s.Stats.Summary(context.Background(), 1)
	if err != nil {
		t.Fatal(err)
	}
	if len(sum.Total) != 3 || sum.Total["app_open"] != 1 || sum.Total["generation_end"] != 1 || sum.Total["download"] != 1 || sum.Known != 1 {
		t.Fatalf("%+v", sum)
	}
	if sum.Installs[0] != (stats.Install{OS: "mac", Version: "0.1.14", N: 1}) {
		t.Fatalf("%+v", sum.Installs)
	}
}

func TestReportsAreRefused(t *testing.T) {
	s, call := reportSite(t)
	one := `"reports":[{"id":"11111111-1111-4111-8111-111111111111","name":"app_open"}]`
	for _, body := range []string{"", "{}", `{"install":"zhang-san","version":"0.1.14","os":"mac",` + one + `}`,
		`{"install":"` + install + `","version":"0.1.14 (Zhang)","os":"mac",` + one + `}`, `{"install":"` + install + `","version":"0.1.14","os":"mac","reports":[]}`} {
		if code, _ := call("POST", "/device/reports", body); code != 400 {
			t.Errorf("%s: %d", body, code)
		}
	}
	good := `{"install":"` + install + `","version":"0.1.14","os":"mac",` + one + `}`
	last := 0
	for range 60 {
		last, _ = call("POST", "/device/reports", good)
	}
	if last != 429 {
		t.Fatal("one address may send as often as it likes")
	}
	s.Stats = nil
	if code, _ := call("POST", "/device/reports", good); code != 503 {
		t.Fatal("without its file the statistics are away, and clients try again later")
	}
	if code, _ := call("GET", "/download/mac?v=0.1.13", ""); code != 302 {
		t.Fatal("downloads need no statistics")
	}
}
