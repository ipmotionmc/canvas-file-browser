package main

import (
	"log"
	"net/http"
	"strconv"
)

// admin wraps a route of the admin page. Admins are users of this website like any other, let in with
// `site admin add <email>` on the server; nothing the website offers can make someone an admin.
func (s *Server) admin(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u := s.user(r)
		switch {
		case u == nil:
			fail(w, 401, "unauthorized", "请先登录")
		case !u.Admin:
			fail(w, 403, "forbidden", "这个账号没有后台权限")
		default:
			next(w, r)
		}
	}
}

func (s *Server) adminStats(w http.ResponseWriter, r *http.Request) {
	if s.Stats == nil {
		fail(w, 503, "unavailable", "使用统计暂时不可用")
		return
	}
	days, _ := strconv.Atoi(r.URL.Query().Get("days"))
	if days < 1 || days > 90 {
		days = 30
	}
	out, err := s.Stats.Summary(r.Context(), days)
	if err != nil {
		log.Printf("admin stats: %v", err)
		fail(w, 500, "internal", "读取统计失败，请稍后再试")
		return
	}
	reply(w, 200, out)
}
