package main

import (
	"bytes"
	"encoding/json"
	"io"
	"log"
	"net/http"
)

// Share reaches services/share on this server, where published works are kept, for the admin page.
type Share struct {
	Base, Token string
	Client      *http.Client
}

// ask passes a request on and answers with what came back, or that the service did not.
func (s *Server) askShare(w http.ResponseWriter, r *http.Request, method, path string, body []byte) (int, []byte) {
	if s.Share == nil {
		fail(w, 503, "unavailable", "还没有接入作品分享服务")
		return 0, nil
	}
	req, err := http.NewRequestWithContext(r.Context(), method, s.Share.Base+path, bytes.NewReader(body))
	if err == nil {
		req.Header.Set("Authorization", "Bearer "+s.Share.Token)
		var res *http.Response
		if res, err = s.Share.Client.Do(req); err == nil {
			defer res.Body.Close()
			var data []byte
			if data, err = io.ReadAll(io.LimitReader(res.Body, 8<<20)); err == nil && res.StatusCode != 401 {
				return res.StatusCode, data
			}
		}
	}
	log.Printf("share %s: %v", path, err)
	fail(w, 502, "upstream", "作品分享服务没有回应，请稍后再试")
	return 0, nil
}

func (s *Server) adminWorks(w http.ResponseWriter, r *http.Request) {
	status, data := s.askShare(w, r, http.MethodGet, "/_/admin/overview", nil)
	if status == 0 {
		return
	}
	var out map[string]any
	if status != 200 || json.Unmarshal(data, &out) != nil {
		fail(w, 502, "upstream", "作品分享服务没有回应，请稍后再试")
		return
	}
	// Names repeat; the address says who it is. Only this backend knows it.
	users, _ := out["users"].([]any)
	for _, item := range users {
		if user, ok := item.(map[string]any); ok {
			id, _ := user["id"].(string)
			user["email"] = s.Store.Email(id)
		}
	}
	reply(w, 200, out)
}

func (s *Server) adminChangeWorks(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Action string `json:"action"`
		ID     string `json:"id"`
		Value  string `json:"value"`
	}
	if !readJSON(r, &in) {
		fail(w, 400, "invalid_request", "请求格式不正确")
		return
	}
	body, _ := json.Marshal(in)
	if status, data := s.askShare(w, r, http.MethodPost, "/_/admin/change", body); status != 0 {
		if u := s.user(r); u != nil && status == 200 {
			log.Printf("admin %s: works %s %s", u.ID, in.Action, in.ID)
		}
		reply(w, status, json.RawMessage(data))
	}
}
