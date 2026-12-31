// Package stats counts what clients report: how many installations are in use, and how often things happen.
// Reports are added up as they arrive. A single report is never kept, only the day's totals and which
// installation was used on which day.
//
// It lives in a file of its own, apart from the site's users, so nothing in it leads to an account.
package stats

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"time"

	_ "modernc.org/sqlite"
)

const (
	usedDays  = 90      // how long it is known which installation was used on which day
	seenDays  = 5       // how long a report's id is known, so a repeated one is not counted again
	lateHours = 72      // a report older than this counts as this old
	dailyCap  = 200_000 // reports counted a day at most; the rest is dropped
)

type Store struct {
	db  *sql.DB
	now func() time.Time
}

// Report is one thing that happened. Install is a random id an installation made for itself; a report from
// a server, such as a download, has none.
type Report struct {
	ID      string            `json:"id"`
	Name    string            `json:"name"`
	At      int64             `json:"at"`
	Install string            `json:"install"`
	Version string            `json:"version"`
	OS      string            `json:"os"`
	Props   map[string]string `json:"props"`
	Value   int64             `json:"value"` // added up beside the count, such as seconds taken
}

func Open(file string) (*Store, error) {
	db, err := sql.Open("sqlite", fmt.Sprintf("file:%s?_pragma=busy_timeout(3000)&_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)&_txlock=immediate", file))
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(4)
	if _, err := db.Exec(schema); err != nil {
		db.Close()
		return nil, err
	}
	return &Store{db: db, now: time.Now}, nil
}

// At answers a store that takes now for the present, for demo data and tests.
func (s *Store) At(now func() time.Time) *Store { return &Store{db: s.db, now: now} }

func (s *Store) Close() error { return s.db.Close() }

const schema = `
-- How often something happened on a day, by everything said about it. Kept for good.
-- The names _used and _new count installations: used that day, and seen for the first time.
CREATE TABLE IF NOT EXISTS daily (
  day TEXT NOT NULL, name TEXT NOT NULL,
  os TEXT NOT NULL DEFAULT '', version TEXT NOT NULL DEFAULT '', props TEXT NOT NULL DEFAULT '{}',
  n INTEGER NOT NULL DEFAULT 0, value INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, name, os, version, props)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS installs (
  install TEXT PRIMARY KEY, first_day TEXT NOT NULL, last_day TEXT NOT NULL,
  os TEXT NOT NULL DEFAULT '', version TEXT NOT NULL DEFAULT ''
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS installs_first ON installs(first_day);
CREATE TABLE IF NOT EXISTS used (
  day TEXT NOT NULL, install TEXT NOT NULL,
  PRIMARY KEY (day, install)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS seen (
  id TEXT PRIMARY KEY, day TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS seen_day ON seen(day);
`

func day(t time.Time) string { return t.Format("2006-01-02") }

func add(ctx context.Context, tx *sql.Tx, day, name, os, version, props string, n, value int64) error {
	_, err := tx.ExecContext(ctx, `INSERT INTO daily(day, name, os, version, props, n, value) VALUES (?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT DO UPDATE SET n = n + excluded.n, value = value + excluded.value`, day, name, os, version, props, n, value)
	return err
}

func changed(res sql.Result, err error) (bool, error) {
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n > 0, err
}

// Add counts valid reports, each id once, and answers how many were new.
func (s *Store) Add(ctx context.Context, reports []Report) (int, error) {
	now := s.now()
	today := day(now)
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	var had int
	if err := tx.QueryRowContext(ctx, "SELECT COUNT(*) FROM seen WHERE day = ?", today).Scan(&had); err != nil {
		return 0, err
	}
	added := 0
	for _, r := range reports {
		if had+added >= dailyCap {
			break
		}
		fresh, err := changed(tx.ExecContext(ctx, "INSERT OR IGNORE INTO seen(id, day) VALUES (?, ?)", r.ID, today))
		if err != nil {
			return 0, err
		}
		if !fresh {
			continue
		}
		added++
		// A client's clock may be wrong, and what it could not send at once comes later.
		at := time.UnixMilli(r.At).In(now.Location())
		if r.At <= 0 || at.After(now) {
			at = now
		} else if oldest := now.Add(-lateHours * time.Hour); at.Before(oldest) {
			at = oldest
		}
		on := day(at)
		props := "{}"
		if len(r.Props) > 0 {
			raw, _ := json.Marshal(r.Props) // sorted by key, so the same things said make the same row
			props = string(raw)
		}
		if err := add(ctx, tx, on, r.Name, r.OS, r.Version, props, 1, r.Value); err != nil {
			return 0, err
		}
		if r.Install == "" {
			continue
		}
		first, err := changed(tx.ExecContext(ctx, "INSERT OR IGNORE INTO used(day, install) VALUES (?, ?)", on, r.Install))
		if err != nil {
			return 0, err
		}
		if first {
			if err := add(ctx, tx, on, "_used", r.OS, r.Version, "{}", 1, 0); err != nil {
				return 0, err
			}
		}
		created, err := changed(tx.ExecContext(ctx, "INSERT OR IGNORE INTO installs(install, first_day, last_day, os, version) VALUES (?, ?, ?, ?, ?)", r.Install, on, on, r.OS, r.Version))
		if err != nil {
			return 0, err
		}
		if created {
			err = add(ctx, tx, on, "_new", r.OS, r.Version, "{}", 1, 0)
		} else {
			_, err = tx.ExecContext(ctx, "UPDATE installs SET last_day = ?, os = ?, version = ? WHERE install = ? AND last_day <= ?", on, r.OS, r.Version, r.Install, on)
		}
		if err != nil {
			return 0, err
		}
	}
	return added, tx.Commit()
}

// Raise sets a day's total to n unless it is higher already: numbers counted elsewhere can be brought in
// again and again without counting twice.
func (s *Store) Raise(ctx context.Context, day, name, os, version string, n int64) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO daily(day, name, os, version, n) VALUES (?, ?, ?, ?, ?)
		ON CONFLICT DO UPDATE SET n = MAX(n, excluded.n)`, day, name, os, version, n)
	return err
}

// Clean forgets which installation was used on days long past, and old report ids.
func (s *Store) Clean(ctx context.Context) error {
	now := s.now()
	if _, err := s.db.ExecContext(ctx, "DELETE FROM used WHERE day < ?", day(now.AddDate(0, 0, -usedDays))); err != nil {
		return err
	}
	_, err := s.db.ExecContext(ctx, "DELETE FROM seen WHERE day < ?", day(now.AddDate(0, 0, -seenDays)))
	return err
}

type Day struct {
	Day    string           `json:"day"`
	Used   int64            `json:"used"`
	New    int64            `json:"new"`
	Counts map[string]int64 `json:"counts"`
}
type Row struct {
	Name    string            `json:"name"`
	OS      string            `json:"os"`
	Version string            `json:"version"`
	Props   map[string]string `json:"props"`
	N       int64             `json:"n"`
	Value   int64             `json:"value"`
}
type Install struct {
	OS      string `json:"os"`
	Version string `json:"version"`
	N       int64  `json:"n"`
}

// Kept is how many of the installations first seen long enough ago were used again exactly that many days later.
type Kept struct {
	Of   int64 `json:"of"`
	Kept int64 `json:"kept"`
}
type Summary struct {
	Days     []Day            `json:"days"`
	Rows     []Row            `json:"rows"`     // the period's reports, by everything said about them
	Installs []Install        `json:"installs"` // used in the period, by the version they had last
	Total    map[string]int64 `json:"total"`    // since the first report, by name
	Known    int64            `json:"known"`    // installations ever seen
	Used7    int64            `json:"used_7d"`
	Used30   int64            `json:"used_30d"`
	Next     Kept             `json:"next_day"`
	Week     Kept             `json:"day_7"`
}

// Summary is what the admin page shows of the last days, today included.
func (s *Store) Summary(ctx context.Context, days int) (*Summary, error) {
	now := s.now()
	from := day(now.AddDate(0, 0, 1-days))
	out := &Summary{Days: make([]Day, days), Rows: []Row{}, Installs: []Install{}, Total: map[string]int64{}}
	index := map[string]int{}
	for i := range out.Days {
		d := day(now.AddDate(0, 0, 1-days+i))
		out.Days[i] = Day{Day: d, Counts: map[string]int64{}}
		index[d] = i
	}
	each := func(query string, scan func(rows *sql.Rows) error, args ...any) error {
		rows, err := s.db.QueryContext(ctx, query, args...)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			if err := scan(rows); err != nil {
				return err
			}
		}
		return rows.Err()
	}
	if err := each("SELECT day, name, SUM(n) FROM daily WHERE day >= ? GROUP BY day, name", func(rows *sql.Rows) error {
		var d, name string
		var n int64
		if err := rows.Scan(&d, &name, &n); err != nil {
			return err
		}
		i, ok := index[d]
		switch {
		case !ok:
		case name == "_used":
			out.Days[i].Used = n
		case name == "_new":
			out.Days[i].New = n
		default:
			out.Days[i].Counts[name] = n
		}
		return nil
	}, from); err != nil {
		return nil, err
	}
	if err := each(`SELECT name, os, version, props, SUM(n), SUM(value) FROM daily WHERE day >= ? AND name NOT LIKE '\_%' ESCAPE '\'
		GROUP BY name, os, version, props ORDER BY SUM(n) DESC LIMIT 2000`, func(rows *sql.Rows) error {
		var r Row
		var props string
		if err := rows.Scan(&r.Name, &r.OS, &r.Version, &props, &r.N, &r.Value); err != nil {
			return err
		}
		out.Rows = append(out.Rows, r)
		return json.Unmarshal([]byte(props), &out.Rows[len(out.Rows)-1].Props)
	}, from); err != nil {
		return nil, err
	}
	if err := each("SELECT os, version, COUNT(*) FROM installs WHERE last_day >= ? GROUP BY os, version ORDER BY COUNT(*) DESC LIMIT 200", func(rows *sql.Rows) error {
		var i Install
		if err := rows.Scan(&i.OS, &i.Version, &i.N); err != nil {
			return err
		}
		out.Installs = append(out.Installs, i)
		return nil
	}, from); err != nil {
		return nil, err
	}
	if err := each(`SELECT name, SUM(n) FROM daily WHERE name NOT LIKE '\_%' ESCAPE '\' GROUP BY name`, func(rows *sql.Rows) error {
		var name string
		var n int64
		if err := rows.Scan(&name, &n); err != nil {
			return err
		}
		out.Total[name] = n
		return nil
	}); err != nil {
		return nil, err
	}
	one := func(query string, into []any, args ...any) error {
		return s.db.QueryRowContext(ctx, query, args...).Scan(into...)
	}
	if err := one("SELECT COUNT(*) FROM installs", []any{&out.Known}); err != nil {
		return nil, err
	}
	for _, w := range []struct {
		days int
		into *int64
	}{{7, &out.Used7}, {30, &out.Used30}} {
		if err := one("SELECT COUNT(DISTINCT install) FROM used WHERE day >= ?", []any{w.into}, day(now.AddDate(0, 0, 1-w.days))); err != nil {
			return nil, err
		}
	}
	for _, w := range []struct {
		after int
		into  *Kept
	}{{1, &out.Next}, {7, &out.Week}} {
		// Only days that are over: today's returns are still coming in.
		if err := one(`SELECT COUNT(*), COUNT(u.install) FROM installs i LEFT JOIN used u
			ON u.install = i.install AND u.day = date(i.first_day, ?)
			WHERE i.first_day >= ? AND i.first_day < ?`, []any{&w.into.Of, &w.into.Kept},
			fmt.Sprintf("+%d days", w.after), day(now.AddDate(0, 0, 1-min(days, usedDays-w.after)-w.after)), day(now.AddDate(0, 0, -w.after))); err != nil {
			return nil, err
		}
	}
	return out, nil
}
