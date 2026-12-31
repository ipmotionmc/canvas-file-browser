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
	// Media is the media credits for pictures, videos and audio, apart from the tokens.
	Media MediaWallet `json:"media"`
	// Space is how much a user may publish, in megabytes. nil from a quota center that does not know of it.
	Space *SpaceWallet `json:"space,omitempty"`
	// Expiring is the soonest part of the tokens that will expire.
	Expiring *Expiring `json:"expiring"`
}

type Expiring struct {
	Amount int64 `json:"amount"`
	At     int64 `json:"at"`
}

type SpaceWallet struct {
	Limit int64 `json:"limit"`
}

type MediaWallet struct {
	Granted   int64     `json:"granted"`
	Held      int64     `json:"held"`
	Spent     int64     `json:"spent"`
	Available int64     `json:"available"`
	Expiring  *Expiring `json:"expiring"`
}

type Account struct {
	ID     string `json:"id"`
	Status string `json:"status"`
	Wallet Wallet `json:"wallet"`
}

type Grant struct {
	ID        string `json:"id"`
	Amount    int64  `json:"amount"`
	Unit      string `json:"unit"` // token, media or space
	Kind      string `json:"kind"`
	Title     string `json:"title"`
	Note      string `json:"note"`
	CreatedAt int64  `json:"created_at"`
	ReadAt    *int64 `json:"read_at"`
	// ExpiresAt is when what is left of the grant is voided; nil never.
	ExpiresAt *int64 `json:"expires_at"`
	Expired   bool   `json:"expired"`
}

type QuotaError struct {
	Status int
	Code   string
	Msg    string
	Detail json.RawMessage
}

func (e *QuotaError) Error() string {
	return fmt.Sprintf("quota center %d %s: %s", e.Status, e.Code, e.Msg)
}

func (q *Quota) call(ctx context.Context, method, path string, body, out any) error {
	return q.callWith(ctx, method, path, nil, body, out)
}

func (q *Quota) callWith(ctx context.Context, method, path string, header map[string]string, body, out any) error {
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
	for k, v := range header {
		req.Header.Set(k, v)
	}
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
			Error struct {
				Code, Message string
				Detail        json.RawMessage
			} `json:"error"`
		}
		json.Unmarshal(data, &e)
		return &QuotaError{Status: res.StatusCode, Code: e.Error.Code, Msg: e.Error.Message, Detail: e.Error.Detail}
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

// Charge is one media job's credits in the quota center.
type Charge struct {
	ID     string `json:"id"`
	Kind   string `json:"kind"`
	Model  string `json:"model"`
	Held   int64  `json:"held"`
	Amount *int64 `json:"amount"`
	State  string `json:"state"`
}

type HoldInput struct {
	Amount int64  `json:"amount"`
	Kind   string `json:"kind"`
	Model  string `json:"model"`
	Title  string `json:"title"`
}

// Hold sets media credits aside for a job about to run.
func (q *Quota) Hold(ctx context.Context, account string, in HoldInput, idem string) (*Charge, *MediaWallet, error) {
	var out struct {
		Charge Charge      `json:"charge"`
		Media  MediaWallet `json:"media"`
	}
	header := map[string]string{}
	if idem != "" {
		header["Idempotency-Key"] = idem
	}
	err := q.callWith(ctx, http.MethodPost, "/api/v1/accounts/"+url.PathEscape(account)+"/media/holds", header, in, &out)
	return &out.Charge, &out.Media, err
}

// Settle ends a held charge at what the job cost; nil settles all of it.
func (q *Quota) Settle(ctx context.Context, charge string, amount *int64) (*Charge, error) {
	var c Charge
	err := q.call(ctx, http.MethodPost, "/api/v1/media/charges/"+url.PathEscape(charge)+"/settle", map[string]any{"amount": amount}, &c)
	return &c, err
}

// ReportSpace tells how much of their space someone uses. It is not spent: deleting gives it back.
func (q *Quota) ReportSpace(ctx context.Context, account string, bytes int64) error {
	return q.call(ctx, http.MethodPut, "/api/v1/accounts/"+url.PathEscape(account)+"/space", map[string]any{"used_bytes": bytes}, nil)
}

// Release gives a held charge back.
func (q *Quota) Release(ctx context.Context, charge, reason string) (*Charge, error) {
	var c Charge
	err := q.call(ctx, http.MethodPost, "/api/v1/media/charges/"+url.PathEscape(charge)+"/release", map[string]any{"reason": reason}, &c)
	return &c, err
}
