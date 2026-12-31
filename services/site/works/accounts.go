// Package works publishes what people made in 唐伯虎: a page, a film or some pictures get a link that any
// browser opens. The desktop client uploads with its device token; everything else here is public.
//
// Its handler is served on a host of its own (share.shinghan.com), on a port of its own. A published page
// runs scripts its author wrote, so it must never share an origin with the website, whose cookies sign
// people in. What works need of the website, who someone is and how much space they have, comes in through
// People.
package works

import (
	"context"
	"errors"
	"sync"
	"time"
)

type Account struct{ ID, Name string }

var (
	ErrSignedOut = errors.New("signed out")
	ErrSuspended = errors.New("suspended")
)

type People interface {
	// Of answers whose a client's token is, or ErrSignedOut.
	Of(token string) (Account, error)
	// Space is what a person may publish in total, in bytes, or ErrSuspended. The quota center decides it.
	Space(ctx context.Context, user string) (int64, error)
	// Used tells the quota center how much of it is taken.
	Used(ctx context.Context, user string, bytes int64) error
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
