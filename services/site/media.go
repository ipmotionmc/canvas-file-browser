package main

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strings"
)

// The generation service charges a signed-in user's media credits through
// these routes. It sends the user's device token from the desktop client,
// and its own service token, which no browser or client has. Holding,
// settling and releasing need both, so a client can never release its own
// charge and generate for free.

func (s *Server) service(w http.ResponseWriter, r *http.Request) bool {
	token, _ := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	given, want := sha256.Sum256([]byte(strings.TrimSpace(token))), sha256.Sum256([]byte(s.ServiceToken))
	if s.ServiceToken == "" || subtle.ConstantTimeCompare(given[:], want[:]) != 1 {
		fail(w, 401, "unauthorized", "服务令牌无效")
		return false
	}
	return true
}

// failQuota answers a quota center error in the site's words.
func failQuota(w http.ResponseWriter, what string, err error) {
	var qe *QuotaError
	if errors.As(err, &qe) {
		switch {
		case qe.Status == 402:
			out := map[string]any{"error": map[string]any{"code": "insufficient_media_credits", "message": "媒体积分不足，请到官网查看余额"}}
			if len(qe.Detail) > 0 {
				out["error"].(map[string]any)["detail"] = json.RawMessage(qe.Detail)
			}
			reply(w, 402, out)
			return
		case qe.Status == 403:
			fail(w, 403, "account_disabled", "账户已暂停使用，如有疑问请联系我们")
			return
		case qe.Status == 404 || qe.Status == 409 || qe.Status == 422:
			fail(w, qe.Status, qe.Code, qe.Msg)
			return
		}
	}
	log.Printf("%s: %v", what, err)
	fail(w, 502, "upstream", "暂时无法扣费，请稍后再试")
}

// deviceOf finds the user a device token from the client belongs to.
func (s *Server) deviceOf(w http.ResponseWriter, raw string) *User {
	token := strings.TrimSpace(raw)
	if !strings.HasPrefix(token, "bd_") || len(token) != 67 {
		fail(w, 401, "unauthorized", "请在客户端重新登录唐伯虎账号")
		return nil
	}
	u, err := s.Store.DeviceUser(token)
	if err != nil {
		fail(w, 401, "unauthorized", "请在客户端重新登录唐伯虎账号")
		return nil
	}
	return u
}

// mediaWhoami tells the generation service whose a device token is, so a
// user can only follow their own video tasks.
func (s *Server) mediaWhoami(w http.ResponseWriter, r *http.Request) {
	if !s.service(w, r) {
		return
	}
	var in struct {
		DeviceToken string `json:"device_token"`
	}
	readJSON(r, &in)
	if u := s.deviceOf(w, in.DeviceToken); u != nil {
		reply(w, 200, map[string]any{"user": map[string]string{"id": u.ID, "name": u.Name}})
	}
}

func (s *Server) mediaHold(w http.ResponseWriter, r *http.Request) {
	if !s.service(w, r) {
		return
	}
	var in struct {
		DeviceToken    string `json:"device_token"`
		IdempotencyKey string `json:"idempotency_key"`
		HoldInput
	}
	if !readJSON(r, &in) {
		fail(w, 400, "invalid_request", "请求格式不正确")
		return
	}
	u := s.deviceOf(w, in.DeviceToken)
	if u == nil {
		return
	}
	s.link(r.Context(), u)
	if u.AccountID == "" {
		fail(w, 503, "upstream", "暂时无法开通额度，请稍后再试")
		return
	}
	idem := ""
	if in.IdempotencyKey != "" {
		idem = u.ID + ":" + in.IdempotencyKey
	}
	charge, media, err := s.Quota.Hold(r.Context(), u.AccountID, in.HoldInput, idem)
	if err != nil {
		failQuota(w, "hold "+u.ID, err)
		return
	}
	reply(w, 200, map[string]any{"charge": charge, "media": media, "user": map[string]string{"id": u.ID, "name": u.Name}})
}

func (s *Server) mediaSettle(w http.ResponseWriter, r *http.Request) {
	if !s.service(w, r) {
		return
	}
	var in struct {
		ChargeID string `json:"charge_id"`
		Amount   *int64 `json:"amount"`
	}
	if !readJSON(r, &in) || in.ChargeID == "" {
		fail(w, 400, "invalid_request", "请求格式不正确")
		return
	}
	c, err := s.Quota.Settle(r.Context(), in.ChargeID, in.Amount)
	if err != nil {
		failQuota(w, "settle "+in.ChargeID, err)
		return
	}
	reply(w, 200, map[string]any{"charge": c})
}

func (s *Server) mediaRelease(w http.ResponseWriter, r *http.Request) {
	if !s.service(w, r) {
		return
	}
	var in struct {
		ChargeID string `json:"charge_id"`
		Reason   string `json:"reason"`
	}
	if !readJSON(r, &in) || in.ChargeID == "" {
		fail(w, 400, "invalid_request", "请求格式不正确")
		return
	}
	c, err := s.Quota.Release(r.Context(), in.ChargeID, in.Reason)
	if err != nil {
		failQuota(w, "release "+in.ChargeID, err)
		return
	}
	reply(w, 200, map[string]any{"charge": c})
}
