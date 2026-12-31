package stats

import (
	"context"
	"path/filepath"
	"testing"
	"time"
)

func open(t *testing.T, now *time.Time) *Store {
	t.Helper()
	s, err := Open(filepath.Join(t.TempDir(), "stats.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	return s.At(func() time.Time { return *now })
}

func TestCountsEachReportOnce(t *testing.T) {
	now := time.Date(2027, 1, 10, 12, 0, 0, 0, time.Local)
	s, ctx := open(t, &now), context.Background()
	made := Report{ID: "report-1", Name: "generation_end", Install: "install-a", Version: "0.1.14", OS: "mac", Props: map[string]string{"model": "seedance", "result": "ok"}, Value: 40}
	other := made
	other.ID, other.Value = "report-2", 20
	if n, err := s.Add(ctx, []Report{made, other, made}); err != nil || n != 2 {
		t.Fatalf("added %d: %v", n, err)
	}
	if n, _ := s.Add(ctx, []Report{made}); n != 0 {
		t.Fatal("a repeated request was counted again")
	}
	sum, err := s.Summary(ctx, 7)
	if err != nil {
		t.Fatal(err)
	}
	if len(sum.Rows) != 1 || sum.Rows[0].N != 2 || sum.Rows[0].Value != 60 || sum.Rows[0].Props["model"] != "seedance" {
		t.Fatalf("rows: %+v", sum.Rows)
	}
	today := sum.Days[len(sum.Days)-1]
	if today.Day != "2027-01-10" || today.Used != 1 || today.New != 1 || today.Counts["generation_end"] != 2 || sum.Known != 1 {
		t.Fatalf("today: %+v", today)
	}
}

func TestLateAndWrongClocks(t *testing.T) {
	now := time.Date(2027, 1, 10, 12, 0, 0, 0, time.Local)
	s, ctx := open(t, &now), context.Background()
	s.Add(ctx, []Report{
		{ID: "yesterday", Name: "app_open", At: now.Add(-20 * time.Hour).UnixMilli()},
		{ID: "long-ago", Name: "app_open", At: now.AddDate(-1, 0, 0).UnixMilli()},
		{ID: "tomorrow", Name: "app_open", At: now.AddDate(0, 0, 1).UnixMilli()},
	})
	sum, _ := s.Summary(ctx, 4)
	for i, want := range []int64{1, 0, 1, 1} { // the 7th, 8th, 9th, 10th
		if got := sum.Days[i].Counts["app_open"]; got != want {
			t.Fatalf("%s: %d, not %d", sum.Days[i].Day, got, want)
		}
	}
}

func TestWhoComesBack(t *testing.T) {
	now := time.Date(2027, 1, 1, 9, 0, 0, 0, time.Local)
	s, ctx := open(t, &now), context.Background()
	n := 0
	use := func(installs ...string) {
		for _, install := range installs {
			n++
			s.Add(ctx, []Report{{ID: "report-" + time.Duration(n).String(), Name: "app_open", Install: install, Version: "1", OS: "mac"}})
		}
	}
	use("install-a", "install-b")
	now = now.AddDate(0, 0, 1)
	use("install-a", "install-c") // c is new today, so it is too early to say
	sum, err := s.Summary(ctx, 7)
	if err != nil {
		t.Fatal(err)
	}
	if sum.Next != (Kept{0, 0}) {
		t.Fatalf("today is not over: %+v", sum.Next)
	}
	now = now.AddDate(0, 0, 1)
	if sum, _ = s.Summary(ctx, 7); sum.Next != (Kept{2, 1}) || sum.Used7 != 3 || sum.Week != (Kept{0, 0}) {
		t.Fatalf("next day: %+v, 7 days: %d", sum.Next, sum.Used7)
	}

	now = now.AddDate(0, 0, 200)
	if err := s.Clean(ctx); err != nil {
		t.Fatal(err)
	}
	var used, seen, daily int
	s.db.QueryRow("SELECT (SELECT COUNT(*) FROM used), (SELECT COUNT(*) FROM seen), (SELECT COUNT(*) FROM daily)").Scan(&used, &seen, &daily)
	if used != 0 || seen != 0 || daily == 0 {
		t.Fatalf("used %d, seen %d, daily %d", used, seen, daily)
	}
}

func TestRaiseIsRepeatable(t *testing.T) {
	now := time.Date(2027, 1, 10, 12, 0, 0, 0, time.Local)
	s, ctx := open(t, &now), context.Background()
	s.Add(ctx, []Report{{ID: "download-1", Name: "download", OS: "mac", Version: "0.1.13"}})
	for range 2 {
		if err := s.Raise(ctx, "2027-01-10", "download", "mac", "0.1.13", 5); err != nil {
			t.Fatal(err)
		}
	}
	s.Raise(ctx, "2027-01-10", "download", "mac", "0.1.13", 3)
	if sum, _ := s.Summary(ctx, 1); sum.Total["download"] != 5 || sum.Known != 0 {
		t.Fatalf("downloads: %+v", sum.Total)
	}
}
