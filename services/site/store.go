package main

import (
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"fmt"
	"time"

	_ "modernc.org/sqlite"
)

// Store keeps the site's own accounts. Balances and gifts live in the quota
// center; a user only remembers the quota center account it is linked to.
type Store struct{ db *sql.DB }

type User struct {
	ID        string
	Email     string
	Name      string
	Hash      string
	AccountID string // the quota center's account, "" until linked
	CreatedAt int64
	Admin     bool // may open the site's admin page
}

func openStore(file string) (*Store, error) {
	db, err := sql.Open("sqlite", fmt.Sprintf("file:%s?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)&_txlock=immediate", file))
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(4)
	_, err = db.Exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  account_id TEXT,
  created_at INTEGER NOT NULL,
  last_login_at INTEGER
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
-- The desktop client's sign-ins: a long-lived bearer token per device, kept only as a hash.
CREATE TABLE IF NOT EXISTS devices (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);
-- One-time codes for the browser sign-in: the user approves on the website, the client trades the code
-- (with its PKCE verifier) for a device token. Kept only as a hash, for a few minutes, used once.
CREATE TABLE IF NOT EXISTS device_codes (
  code_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  challenge TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  device_name TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);`)
	if err != nil {
		return nil, err
	}
	// Added after the first release.
	var has int
	if err := db.QueryRow("SELECT COUNT(*) FROM pragma_table_info('users') WHERE name = 'admin'").Scan(&has); err != nil {
		return nil, err
	}
	if has == 0 {
		if _, err := db.Exec("ALTER TABLE users ADD COLUMN admin INTEGER NOT NULL DEFAULT 0"); err != nil {
			return nil, err
		}
	}
	return &Store{db}, nil
}

func now() int64 { return time.Now().UnixMilli() }

func randomHex(n int) string {
	b := make([]byte, n)
	rand.Read(b)
	return hex.EncodeToString(b)
}

func digest(s string) string {
	h := sha256.Sum256([]byte(s))
	return hex.EncodeToString(h[:])
}

func (s *Store) scanUser(row *sql.Row) (*User, error) {
	var u User
	var account sql.NullString
	if err := row.Scan(&u.ID, &u.Email, &u.Name, &u.Hash, &account, &u.CreatedAt, &u.Admin); err != nil {
		return nil, err
	}
	u.AccountID = account.String
	return &u, nil
}

const userCols = "id, email, name, password_hash, account_id, created_at, admin"

func (s *Store) CreateUser(email, name, hash string) (*User, error) {
	u := &User{ID: "u_" + randomHex(8), Email: email, Name: name, Hash: hash, CreatedAt: now()}
	_, err := s.db.Exec("INSERT INTO users(id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)", u.ID, email, name, hash, u.CreatedAt)
	return u, err
}

func (s *Store) UserByEmail(email string) (*User, error) {
	return s.scanUser(s.db.QueryRow("SELECT "+userCols+" FROM users WHERE email = ?", email))
}

func (s *Store) Link(userID, accountID string) error {
	_, err := s.db.Exec("UPDATE users SET account_id = ? WHERE id = ?", accountID, userID)
	return err
}

// NewSession returns the cookie value; only its hash is kept.
func (s *Store) NewSession(userID string, ttl time.Duration) (string, error) {
	token := randomHex(32)
	s.db.Exec("DELETE FROM sessions WHERE expires_at < ?", now())
	s.db.Exec("UPDATE users SET last_login_at = ? WHERE id = ?", now(), userID)
	_, err := s.db.Exec("INSERT INTO sessions(token_hash, user_id, expires_at) VALUES (?, ?, ?)", digest(token), userID, now()+ttl.Milliseconds())
	return token, err
}

func (s *Store) SessionUser(token string) (*User, error) {
	return s.scanUser(s.db.QueryRow(`SELECT u.id, u.email, u.name, u.password_hash, u.account_id, u.created_at, u.admin
		FROM sessions x JOIN users u ON u.id = x.user_id WHERE x.token_hash = ? AND x.expires_at > ?`, digest(token), now()))
}

func (s *Store) EndSession(token string) {
	s.db.Exec("DELETE FROM sessions WHERE token_hash = ?", digest(token))
}

// NewDevice returns the device's bearer token; only its hash is kept.
func (s *Store) NewDevice(userID, name string) (string, error) {
	token := "bd_" + randomHex(32)
	_, err := s.db.Exec("INSERT INTO devices(token_hash, user_id, name, created_at) VALUES (?, ?, ?, ?)", digest(token), userID, name, now())
	return token, err
}

func (s *Store) DeviceUser(token string) (*User, error) {
	u, err := s.scanUser(s.db.QueryRow(`SELECT u.id, u.email, u.name, u.password_hash, u.account_id, u.created_at, u.admin
		FROM devices d JOIN users u ON u.id = d.user_id WHERE d.token_hash = ?`, digest(token)))
	if err == nil {
		s.db.Exec("UPDATE devices SET last_used_at = ? WHERE token_hash = ?", now(), digest(token))
	}
	return u, err
}

func (s *Store) EndDevice(token string) {
	s.db.Exec("DELETE FROM devices WHERE token_hash = ?", digest(token))
}

type DeviceCode struct {
	UserID      string
	Challenge   string
	RedirectURI string
	DeviceName  string
}

// NewDeviceCode returns a one-time code that lives for ttl.
func (s *Store) NewDeviceCode(c DeviceCode, ttl time.Duration) (string, error) {
	code := randomHex(24)
	s.db.Exec("DELETE FROM device_codes WHERE expires_at < ?", now())
	_, err := s.db.Exec("INSERT INTO device_codes(code_hash, user_id, challenge, redirect_uri, device_name, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
		digest(code), c.UserID, c.Challenge, c.RedirectURI, c.DeviceName, now()+ttl.Milliseconds())
	return code, err
}

// TakeDeviceCode consumes a code: it answers once, then never again.
func (s *Store) TakeDeviceCode(code string) (*DeviceCode, error) {
	var c DeviceCode
	err := s.db.QueryRow("DELETE FROM device_codes WHERE code_hash = ? AND expires_at > ? RETURNING user_id, challenge, redirect_uri, device_name",
		digest(code), now()).Scan(&c.UserID, &c.Challenge, &c.RedirectURI, &c.DeviceName)
	return &c, err
}

// SetAdmin lets a user into the admin page, or no longer. False when there is no such user.
func (s *Store) SetAdmin(email string, on bool) (bool, error) {
	res, err := s.db.Exec("UPDATE users SET admin = ? WHERE email = ?", on, email)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n > 0, err
}

func (s *Store) Admins() ([]string, error) {
	rows, err := s.db.Query("SELECT email FROM users WHERE admin = 1 ORDER BY email")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var email string
		if err := rows.Scan(&email); err != nil {
			return nil, err
		}
		out = append(out, email)
	}
	return out, rows.Err()
}

func (s *Store) UserByID(id string) (*User, error) {
	return s.scanUser(s.db.QueryRow("SELECT "+userCols+" FROM users WHERE id = ?", id))
}

// Email of a user, "" when there is none with this id.
func (s *Store) Email(userID string) (email string) {
	s.db.QueryRow("SELECT email FROM users WHERE id = ?", userID).Scan(&email)
	return
}
