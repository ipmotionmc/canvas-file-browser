package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"time"
)

// Quota talks to the quota center's app API (/api/v1) as the website app.
// Its secret stays on this server; the browser never sees it.
type Quota struct {
	Base   string // e.g. http://127.0.0.1:28787
	Secret string
	Client *http.Client
}

type Wallet struct {
	Granted   int64 `json:"granted"`
	Used      int64 `json:"used"`
	Remaining int64 `json:"remaining"`
}

type Account struct {
	ID     string `json:"id"`
	Status string `json:"status"`
	Wallet Wallet `json:"wallet"`
}

type Grant struct {
	ID        string `json:"id"`
	Amount    int64  `json:"amount"`
	Kind      string `json:"kind"`
	Title     string `json:"title"`
	Note      string `json:"note"`
	CreatedAt int64  `json:"created_at"`
	ReadAt    *int64 `json:"read_at"`
}

type QuotaError struct {
	Status int
	Code   string
	Msg    string
}

func (e *QuotaError) Error() string { return fmt.Sprintf("quota center %d %s: %s", e.Status, e.Code, e.Msg) }

func (q *Quota) call(ctx context.Context, method, path string, body, out any) error {
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, method, q.Base+path, rd)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+q.Secret)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := q.Client.Do(req)
	if err != nil {
		return &QuotaError{Msg: err.Error()}
	}
	defer res.Body.Close()
	data, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if res.StatusCode >= 300 {
		var e struct {
			Error struct{ Code, Message string } `json:"error"`
		}
		json.Unmarshal(data, &e)
		return &QuotaError{Status: res.StatusCode, Code: e.Error.Code, Msg: e.Error.Message}
	}
	if out != nil {
		return json.Unmarshal(data, out)
	}
	return nil
}

// Upsert creates the user's quota center account, or returns it when it exists.
func (q *Quota) Upsert(ctx context.Context, u *User) (*Account, error) {
	var out struct {
		Account Account `json:"account"`
	}
	err := q.call(ctx, http.MethodPost, "/api/v1/accounts", map[string]string{"external_id": u.ID, "display_name": u.Name, "email": u.Email}, &out)
	return &out.Account, err
}

func (q *Quota) Account(ctx context.Context, id string) (*Account, error) {
	var a Account
	err := q.call(ctx, http.MethodGet, "/api/v1/accounts/"+url.PathEscape(id), nil, &a)
	return &a, err
}

func (q *Quota) Grants(ctx context.Context, id string, unread bool, limit int) ([]Grant, int, error) {
	var out struct {
		Data  []Grant `json:"data"`
		Total int     `json:"total"`
	}
	path := fmt.Sprintf("/api/v1/accounts/%s/grants?limit=%d", url.PathEscape(id), limit)
	if unread {
		path += "&unread=true"
	}
	err := q.call(ctx, http.MethodGet, path, nil, &out)
	if out.Data == nil {
		out.Data = []Grant{}
	}
	return out.Data, out.Total, err
}

func (q *Quota) MarkRead(ctx context.Context, id string, ids []string) error {
	return q.call(ctx, http.MethodPost, "/api/v1/accounts/"+url.PathEscape(id)+"/grants/mark-read", map[string]any{"ids": ids}, nil)
}

type Credential struct {
	BaseURL string `json:"base_url"`
	APIKey  string `json:"api_key"`
	Model   string `json:"model"`
}

// Credential is the account's own gateway key, for its client to call Magpie directly.
func (q *Quota) Credential(ctx context.Context, id string) (*Credential, error) {
	var c Credential
	err := q.call(ctx, http.MethodPost, "/api/v1/accounts/"+url.PathEscape(id)+"/credential", map[string]any{}, &c)
	return &c, err
}
