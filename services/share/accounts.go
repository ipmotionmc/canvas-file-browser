package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"
)

type Account struct {
	ID, Name string
	// Suspended by an operator of the quota center.
	Suspended bool
}

var errSignedOut = errors.New("signed out")

// Accounts asks the website whose a device token is, and remembers the answer for a few minutes.
type Accounts struct {
	Base string
	mu   sync.Mutex
	seen map[string]remembered
}
type remembered struct {
	account Account
	until   time.Time
}

func (a *Accounts) Of(ctx context.Context, token string) (Account, error) {
	if !strings.HasPrefix(token, "bd_") || len(token) != 67 {
		return Account{}, errSignedOut
	}
	a.mu.Lock()
	known, ok := a.seen[token]
	a.mu.Unlock()
	if ok && time.Now().Before(known.until) {
		return known.account, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, a.Base+"/device/me", nil)
	if err != nil {
		return Account{}, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return Account{}, err
	}
	defer res.Body.Close()
	if res.StatusCode == 401 {
		return Account{}, errSignedOut
	}
	var me struct {
		User struct{ ID, Name string }
		Gift struct{ State string }
	}
	if res.StatusCode != 200 {
		return Account{}, errors.New("the website answered " + res.Status)
	}
	if err := json.NewDecoder(res.Body).Decode(&me); err != nil || me.User.ID == "" {
		return Account{}, errors.New("the website's answer has no user")
	}
	account := Account{ID: me.User.ID, Name: me.User.Name, Suspended: me.Gift.State == "disabled"}
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.seen == nil || len(a.seen) > 5000 {
		a.seen = map[string]remembered{}
	}
	a.seen[token] = remembered{account, time.Now().Add(3 * time.Minute)}
	return account, nil
}

// limiter allows n attempts per window for a key.
type limiter struct {
	mu   sync.Mutex
	hits map[string][]time.Time
}

func (l *limiter) allow(key string, n int, window time.Duration) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.hits == nil || len(l.hits) > 20000 {
		l.hits = map[string][]time.Time{}
	}
	kept := l.hits[key][:0]
	for _, t := range l.hits[key] {
		if time.Since(t) < window {
			kept = append(kept, t)
		}
	}
	ok := len(kept) < n
	if ok {
		kept = append(kept, time.Now())
	}
	l.hits[key] = kept
	return ok
}
