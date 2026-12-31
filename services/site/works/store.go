package works

import (
	"crypto/rand"
	"database/sql"
	"errors"
	"fmt"
	"math/big"
	"time"

	_ "modernc.org/sqlite"
)

// Store knows who published what, in a file apart from the website's accounts. The files themselves are in Storage, one blob per content and user:
// updating a page uploads only what changed.
type Store struct {
	db    *sql.DB
	Limit int64 // what a person may publish in total while the quota center has never been heard about them
}

type Work struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	URL       string `json:"url"`
	Bytes     int64  `json:"bytes"`
	Files     int    `json:"files"`
	Version   int    `json:"version"`
	CreatedAt int64  `json:"created_at"`
	UpdatedAt int64  `json:"updated_at"`
	// Why an operator took it offline, "" while it is public.
	Disabled string `json:"disabled,omitempty"`

	UserID string `json:"-"`
	Entry  string `json:"-"` // the page to open; "" shows the files themselves
}

type Usage struct {
	Used      int64 `json:"used"`
	Limit     int64 `json:"limit"`
	FileLimit int64 `json:"file_limit"`
}

type File struct {
	Path   string `json:"path"`
	Size   int64  `json:"size"`
	SHA256 string `json:"sha256"`
}

type Blob struct {
	Key    string
	SHA256 string
	Ext    string
	Size   int64
	Stored bool
}

type Upload struct {
	ID, UserID, WorkID, Title, Entry, Done string
	Bytes                                  int64
}

var errFull = errors.New("over the limit")
var errDisabled = errors.New("disabled")

func Open(file string, limit int64) (*Store, error) {
	db, err := sql.Open("sqlite", fmt.Sprintf("file:%s?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)&_txlock=immediate", file))
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(4)
	_, err = db.Exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  limit_bytes INTEGER, -- as the quota center last said
  blocked TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS works (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  entry TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  version INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  disabled TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS works_user ON works(user_id, updated_at);
-- A key is never used twice, so deleting an old file cannot hit a new one with the same content.
CREATE TABLE IF NOT EXISTS blobs (
  key TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  ext TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  stored INTEGER NOT NULL DEFAULT 0,
  UNIQUE(user_id, sha256, ext)
);
CREATE TABLE IF NOT EXISTS files (
  work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  blob TEXT NOT NULL REFERENCES blobs(key),
  PRIMARY KEY(work_id, path)
);
CREATE INDEX IF NOT EXISTS files_blob ON files(blob);
-- A publication on its way. Nobody sees any of it before it is complete.
CREATE TABLE IF NOT EXISTS uploads (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  work_id TEXT NOT NULL,
  title TEXT NOT NULL,
  entry TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  done TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS upload_files (
  upload_id TEXT NOT NULL REFERENCES uploads(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  blob TEXT NOT NULL REFERENCES blobs(key),
  PRIMARY KEY(upload_id, path)
);
CREATE INDEX IF NOT EXISTS upload_files_blob ON upload_files(blob);
-- Files nothing refers to any more, until the storage has confirmed that they are gone.
CREATE TABLE IF NOT EXISTS trash (key TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY,
  work_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  contact TEXT NOT NULL,
  created_at INTEGER NOT NULL
);`)
	if err != nil {
		return nil, err
	}
	// What the quota center was last told, so that a report that failed is made again. NULL: nothing yet.
	var n int
	if err := db.QueryRow("SELECT COUNT(*) FROM pragma_table_info('users') WHERE name = 'told_bytes'").Scan(&n); err != nil {
		return nil, err
	}
	if n == 0 {
		if _, err := db.Exec("ALTER TABLE users ADD COLUMN told_bytes INTEGER"); err != nil {
			return nil, err
		}
	}
	return &Store{db: db, Limit: limit}, nil
}

func (s *Store) Close() error { return s.db.Close() }

// Allow remembers a person's limit, for when the quota center does not answer.
func (s *Store) Allow(user string, bytes int64) error {
	_, err := s.db.Exec("UPDATE users SET limit_bytes = ? WHERE id = ?", bytes, user)
	return err
}

// Untold are the people whose space changed since the quota center was told, with what they use now.
func (s *Store) Untold() (map[string]int64, error) {
	rows, err := s.db.Query(`SELECT u.id, COALESCE((SELECT SUM(bytes) FROM works WHERE user_id = u.id), 0) AS used FROM users u
		WHERE u.told_bytes IS NOT COALESCE((SELECT SUM(bytes) FROM works WHERE user_id = u.id), 0) LIMIT 500`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]int64{}
	for rows.Next() {
		var id string
		var used int64
		if err := rows.Scan(&id, &used); err != nil {
			return nil, err
		}
		out[id] = used
	}
	return out, rows.Err()
}

func (s *Store) Told(user string, bytes int64) error {
	_, err := s.db.Exec("UPDATE users SET told_bytes = ? WHERE id = ?", bytes, user)
	return err
}

func now() int64 { return time.Now().UnixMilli() }

const letters = "23456789abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ"

// randomID is short enough for a link and too long to guess: 14 letters are 81 bits.
func randomID(n int) string {
	b := make([]byte, n)
	for i := range b {
		k, err := rand.Int(rand.Reader, big.NewInt(int64(len(letters))))
		if err != nil {
			panic(err)
		}
		b[i] = letters[k.Int64()]
	}
	return string(b)
}

func (s *Store) tx(fn func(*sql.Tx) error) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := fn(tx); err != nil {
		return err
	}
	return tx.Commit()
}

// Seen keeps a person's name for the operators, and says why they may not publish, "" when they may.
func (s *Store) Seen(id, name string) (blocked string, err error) {
	err = s.db.QueryRow(`INSERT INTO users(id, name) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name RETURNING blocked`, id, name).Scan(&blocked)
	return
}

type querier interface{ QueryRow(string, ...any) *sql.Row }

func (s *Store) usage(q querier, user string) (u Usage, err error) {
	err = q.QueryRow(`SELECT COALESCE((SELECT SUM(bytes) FROM works WHERE user_id = ?1), 0), COALESCE((SELECT limit_bytes FROM users WHERE id = ?1), ?2)`, user, s.Limit).Scan(&u.Used, &u.Limit)
	return
}
func (s *Store) Usage(user string) (Usage, error) { return s.usage(s.db, user) }

const workCols = `id, user_id, title, entry, bytes, version, created_at, updated_at, disabled, (SELECT COUNT(*) FROM files WHERE work_id = works.id)`

func scanWork(row interface{ Scan(...any) error }) (*Work, error) {
	var w Work
	err := row.Scan(&w.ID, &w.UserID, &w.Title, &w.Entry, &w.Bytes, &w.Version, &w.CreatedAt, &w.UpdatedAt, &w.Disabled, &w.Files)
	return &w, err
}

func (s *Store) Works(user string) ([]*Work, error) {
	return s.works("WHERE user_id = ? ORDER BY updated_at DESC", user)
}
func (s *Store) works(where string, args ...any) ([]*Work, error) {
	rows, err := s.db.Query("SELECT "+workCols+" FROM works "+where, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []*Work{}
	for rows.Next() {
		w, err := scanWork(rows)
		if err != nil {
			return nil, err
		}
		list = append(list, w)
	}
	return list, rows.Err()
}

// Work answers a published work, with the reason when it or its author was taken offline.
func (s *Store) Work(id string) (*Work, error) {
	w, err := scanWork(s.db.QueryRow("SELECT "+workCols+" FROM works WHERE id = ?", id))
	if err != nil {
		return nil, err
	}
	var blocked string
	if err := s.db.QueryRow("SELECT blocked FROM users WHERE id = ?", w.UserID).Scan(&blocked); err != nil {
		return nil, err
	}
	if w.Disabled == "" {
		w.Disabled = blocked
	}
	return w, nil
}

func (s *Store) File(work, path string) (*Blob, error) {
	var b Blob
	err := s.db.QueryRow(`SELECT b.key, b.sha256, b.ext, b.bytes, b.stored FROM files f JOIN blobs b ON b.key = f.blob WHERE f.work_id = ? AND f.path = ?`, work, path).
		Scan(&b.Key, &b.SHA256, &b.Ext, &b.Size, &b.Stored)
	return &b, err
}

func (s *Store) Paths(work string) ([]File, error) {
	rows, err := s.db.Query(`SELECT f.path, b.bytes, b.sha256 FROM files f JOIN blobs b ON b.key = f.blob WHERE f.work_id = ? ORDER BY f.path`, work)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var list []File
	for rows.Next() {
		var f File
		if err := rows.Scan(&f.Path, &f.Size, &f.SHA256); err != nil {
			return nil, err
		}
		list = append(list, f)
	}
	return list, rows.Err()
}

// room fails when publishing bytes, in place of the work being updated, goes over the person's limit.
func (s *Store) room(tx *sql.Tx, user, work string, bytes int64) error {
	usage, err := s.usage(tx, user)
	if err != nil {
		return err
	}
	if work != "" {
		var old int64
		var disabled string
		if err := tx.QueryRow("SELECT bytes, disabled FROM works WHERE id = ? AND user_id = ?", work, user).Scan(&old, &disabled); err != nil {
			return err
		}
		if disabled != "" {
			return errDisabled
		}
		usage.Used -= old
	}
	if usage.Used+bytes > usage.Limit {
		return errFull
	}
	return nil
}

const uploadLife = 3 * time.Hour

// Begin notes what will be published and answers the blobs that are still to be sent.
func (s *Store) Begin(up *Upload, files []File) (missing []Blob, err error) {
	up.ID, up.Bytes = randomID(20), 0
	for _, f := range files {
		up.Bytes += f.Size
	}
	err = s.tx(func(tx *sql.Tx) error {
		if err := s.room(tx, up.UserID, up.WorkID, up.Bytes); err != nil {
			return err
		}
		// One that was given up must not hold on to space: a person publishes one version of a work at a time,
		// and what waits altogether is limited as well.
		if up.WorkID != "" {
			if _, err := tx.Exec("DELETE FROM uploads WHERE user_id = ? AND work_id = ? AND done = ''", up.UserID, up.WorkID); err != nil {
				return err
			}
		}
		var waiting int64
		usage, err := s.usage(tx, up.UserID)
		if err != nil {
			return err
		}
		if err := tx.QueryRow("SELECT COALESCE(SUM(bytes), 0) FROM uploads WHERE user_id = ? AND done = ''", up.UserID).Scan(&waiting); err != nil {
			return err
		}
		if waiting > 0 && waiting+up.Bytes > usage.Limit {
			return errFull
		}
		if _, err := tx.Exec("INSERT INTO uploads(id, user_id, work_id, title, entry, bytes, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
			up.ID, up.UserID, up.WorkID, up.Title, up.Entry, up.Bytes, now()+uploadLife.Milliseconds()); err != nil {
			return err
		}
		asked := map[string]bool{}
		for _, f := range files {
			b := Blob{SHA256: f.SHA256, Ext: extension(f.Path), Size: f.Size}
			if err := tx.QueryRow(`INSERT INTO blobs(key, user_id, sha256, ext, bytes) VALUES (?, ?, ?, ?, ?)
				ON CONFLICT(user_id, sha256, ext) DO UPDATE SET sha256 = excluded.sha256 RETURNING key, bytes, stored`,
				up.UserID+"/"+randomID(20)+b.Ext, up.UserID, b.SHA256, b.Ext, b.Size).Scan(&b.Key, &b.Size, &b.Stored); err != nil {
				return err
			}
			if b.Size != f.Size {
				return errors.New("one content with two sizes")
			}
			if _, err := tx.Exec("INSERT INTO upload_files(upload_id, path, blob) VALUES (?, ?, ?)", up.ID, f.Path, b.Key); err != nil {
				return err
			}
			if !b.Stored && !asked[b.Key] {
				asked[b.Key] = true
				missing = append(missing, b)
			}
		}
		return nil
	})
	return
}

func (s *Store) Upload(user, id string) (*Upload, error) {
	var u Upload
	err := s.db.QueryRow("SELECT id, user_id, work_id, title, entry, bytes, done FROM uploads WHERE id = ? AND user_id = ? AND expires_at > ?", id, user, now()).
		Scan(&u.ID, &u.UserID, &u.WorkID, &u.Title, &u.Entry, &u.Bytes, &u.Done)
	return &u, err
}

// Pending are the blobs of an upload that nobody has confirmed yet.
func (s *Store) Pending(upload string) ([]Blob, error) {
	rows, err := s.db.Query("SELECT DISTINCT b.key, b.sha256, b.ext, b.bytes FROM upload_files f JOIN blobs b ON b.key = f.blob WHERE f.upload_id = ? AND b.stored = 0", upload)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var list []Blob
	for rows.Next() {
		var b Blob
		if err := rows.Scan(&b.Key, &b.SHA256, &b.Ext, &b.Size); err != nil {
			return nil, err
		}
		list = append(list, b)
	}
	return list, rows.Err()
}

func (s *Store) Stored(key string) error {
	_, err := s.db.Exec("UPDATE blobs SET stored = 1 WHERE key = ?", key)
	return err
}

// Finish makes the upload what visitors see, all of it at once. Asked again, it answers the same work.
func (s *Store) Finish(up *Upload) (id string, err error) {
	err = s.tx(func(tx *sql.Tx) error {
		if err := tx.QueryRow("SELECT done FROM uploads WHERE id = ?", up.ID).Scan(&id); err != nil || id != "" {
			return err
		}
		if err := s.room(tx, up.UserID, up.WorkID, up.Bytes); err != nil {
			return err
		}
		at := now()
		if id = up.WorkID; id == "" {
			id = randomID(14)
			_, err = tx.Exec("INSERT INTO works(id, user_id, title, entry, bytes, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)", id, up.UserID, up.Title, up.Entry, up.Bytes, at, at)
		} else {
			_, err = tx.Exec("UPDATE works SET title = COALESCE(NULLIF(?, ''), title), entry = ?, bytes = ?, version = version + 1, updated_at = ? WHERE id = ?", up.Title, up.Entry, up.Bytes, at, id)
		}
		if err != nil {
			return err
		}
		for _, q := range []struct {
			sql  string
			args []any
		}{
			{"DELETE FROM files WHERE work_id = ?", []any{id}},
			{"INSERT INTO files(work_id, path, blob) SELECT ?, path, blob FROM upload_files WHERE upload_id = ?", []any{id, up.ID}},
			{"DELETE FROM upload_files WHERE upload_id = ?", []any{up.ID}},
			{"UPDATE uploads SET done = ? WHERE id = ?", []any{id, up.ID}},
		} {
			if _, err := tx.Exec(q.sql, q.args...); err != nil {
				return err
			}
		}
		return nil
	})
	return
}

func (s *Store) Cancel(user, upload string) error {
	_, err := s.db.Exec("DELETE FROM uploads WHERE id = ? AND user_id = ? AND done = ''", upload, user)
	return err
}

func (s *Store) Delete(user, work string) (bool, error) {
	r, err := s.db.Exec("DELETE FROM works WHERE id = ? AND user_id = ?", work, user)
	if err != nil {
		return false, err
	}
	n, err := r.RowsAffected()
	return n > 0, err
}

// Unused forgets the blobs nothing refers to and answers what the storage still has to delete.
func (s *Store) Unused() (keys []string, err error) {
	err = s.tx(func(tx *sql.Tx) error {
		const orphan = "NOT EXISTS (SELECT 1 FROM files WHERE blob = blobs.key) AND NOT EXISTS (SELECT 1 FROM upload_files WHERE blob = blobs.key)"
		if _, err := tx.Exec("DELETE FROM uploads WHERE expires_at < ?", now()); err != nil {
			return err
		}
		if _, err := tx.Exec("INSERT OR IGNORE INTO trash(key) SELECT key FROM blobs WHERE " + orphan); err != nil {
			return err
		}
		if _, err := tx.Exec("DELETE FROM blobs WHERE " + orphan); err != nil {
			return err
		}
		rows, err := tx.Query("SELECT key FROM trash LIMIT 5000")
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var key string
			if err := rows.Scan(&key); err != nil {
				return err
			}
			keys = append(keys, key)
		}
		return rows.Err()
	})
	return
}

func (s *Store) Gone(key string) error {
	_, err := s.db.Exec("DELETE FROM trash WHERE key = ?", key)
	return err
}

func (s *Store) Report(work, reason, contact string) error {
	_, err := s.db.Exec("INSERT INTO reports(work_id, reason, contact, created_at) VALUES (?, ?, ?, ?)", work, reason, contact, now())
	return err
}
