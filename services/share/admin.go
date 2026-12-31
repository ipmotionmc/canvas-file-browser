package main

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

const adminHelp = `用法（在服务器上以服务的用户运行）：
  share list [用户编号]              列出作品，最近更新的在前
  share users                        每个用户的作品数、已用容量和上限
  share reports                      列出举报
  share disable <作品编号> <原因>    停用一个作品，链接立即失效
  share enable <作品编号>            恢复
  share block <用户编号> <原因>      停用某人的全部作品，并禁止再发布
  share unblock <用户编号>           恢复
  share limit <用户编号> <MB|默认>   单独设置容量`

func date(at int64) string { return time.UnixMilli(at).Format("2006-01-02 15:04") }

type AdminUser struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Works   int    `json:"works"`
	Used    int64  `json:"used"`
	Limit   int64  `json:"limit"`
	Blocked string `json:"blocked,omitempty"`
}
type AdminWork struct {
	*Work
	User string `json:"user"`
	Name string `json:"name"`
}
type Report struct {
	Work      string `json:"work"`
	Reason    string `json:"reason"`
	Contact   string `json:"contact"`
	CreatedAt int64  `json:"created_at"`
}

// Users are all who ever published, the ones with the most first.
func (s *Store) Users() ([]AdminUser, error) {
	rows, err := s.db.Query(`SELECT u.id, u.name, u.blocked, COALESCE(u.limit_bytes, ?), COUNT(w.id), COALESCE(SUM(w.bytes), 0) AS used
		FROM users u LEFT JOIN works w ON w.user_id = u.id GROUP BY u.id ORDER BY used DESC, u.id`, s.Limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []AdminUser{}
	for rows.Next() {
		var u AdminUser
		if err := rows.Scan(&u.ID, &u.Name, &u.Blocked, &u.Limit, &u.Works, &u.Used); err != nil {
			return nil, err
		}
		list = append(list, u)
	}
	return list, rows.Err()
}

// Latest are the works that changed last, of everybody or of one person, with their addresses.
func (s *Store) Latest(user, public string) ([]AdminWork, error) {
	where, values := "ORDER BY updated_at DESC LIMIT 200", []any{}
	if user != "" {
		where, values = "WHERE user_id = ? "+where, []any{user}
	}
	works, err := s.works(where, values...)
	if err != nil {
		return nil, err
	}
	list := []AdminWork{}
	for _, w := range works {
		item := AdminWork{Work: w, User: w.UserID}
		if err := s.db.QueryRow("SELECT name FROM users WHERE id = ?", w.UserID).Scan(&item.Name); err != nil {
			return nil, err
		}
		w.URL = public + "/" + w.ID + "/"
		list = append(list, item)
	}
	return list, nil
}

func (s *Store) Reports() ([]Report, error) {
	rows, err := s.db.Query("SELECT work_id, reason, contact, created_at FROM reports ORDER BY id DESC LIMIT 200")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []Report{}
	for rows.Next() {
		var r Report
		if err := rows.Scan(&r.Work, &r.Reason, &r.Contact, &r.CreatedAt); err != nil {
			return nil, err
		}
		list = append(list, r)
	}
	return list, rows.Err()
}

type refusal string

func (r refusal) Error() string { return string(r) }

// Change is everything an operator can do. value is a reason, or a number of megabytes ("" for the default).
func (s *Store) Change(action, id, value string) error {
	value = strings.TrimSpace(value)
	var sql string
	var given any = value
	switch action {
	case "disable", "block":
		if value == "" || utf8.RuneCountInString(value) > 200 {
			return refusal("请写明原因，最多 200 个字")
		}
		sql = map[string]string{"disable": "UPDATE works SET disabled = ? WHERE id = ?", "block": "UPDATE users SET blocked = ? WHERE id = ?"}[action]
	case "enable":
		sql, given = "UPDATE works SET disabled = ? WHERE id = ?", ""
	case "unblock":
		sql, given = "UPDATE users SET blocked = ? WHERE id = ?", ""
	case "limit":
		sql, given = "UPDATE users SET limit_bytes = ? WHERE id = ?", nil
		if value != "" {
			n, err := strconv.ParseInt(value, 10, 64)
			if err != nil || n < 0 || n > 10<<20 {
				return refusal("容量填 MB 数，最多 10 TB")
			}
			given = n << 20
		}
	default:
		return refusal("没有这个操作")
	}
	r, err := s.db.Exec(sql, given, id)
	if err != nil {
		return err
	}
	if n, err := r.RowsAffected(); err != nil || n == 0 {
		return refusal("没有这个编号")
	}
	return nil
}

// admin is what an operator runs on the server. The running service sees the changes at once.
// Names, titles and reports are printed in quotes: other people wrote them.
func admin(s *Store, public string, args []string, out io.Writer) error {
	arg := func(i int) string {
		if i < len(args) {
			return args[i]
		}
		return ""
	}
	switch {
	case args[0] == "list" && len(args) <= 2:
		works, err := s.Latest(arg(1), public)
		if err != nil {
			return err
		}
		for _, w := range works {
			fmt.Fprintf(out, "%s  %s  %s  %q（%s）  %q%s\n", w.URL, date(w.UpdatedAt), size(w.Bytes), w.Name, w.User, w.Title, stopped(w.Disabled))
		}
	case args[0] == "users" && len(args) == 1:
		users, err := s.Users()
		if err != nil {
			return err
		}
		var all int64
		for _, u := range users {
			all += u.Used
			fmt.Fprintf(out, "%s  %q  %d 个作品  %s / %s%s\n", u.ID, u.Name, u.Works, size(u.Used), size(u.Limit), stopped(u.Blocked))
		}
		fmt.Fprintln(out, "合计", size(all))
	case args[0] == "reports" && len(args) == 1:
		reports, err := s.Reports()
		if err != nil {
			return err
		}
		for _, r := range reports {
			fmt.Fprintf(out, "%s  %s/%s/  %q  %q\n", date(r.CreatedAt), public, r.Work, r.Reason, r.Contact)
		}
	case (args[0] == "disable" || args[0] == "block" || args[0] == "limit") && len(args) == 3, (args[0] == "enable" || args[0] == "unblock") && len(args) == 2:
		value := arg(2)
		if args[0] == "limit" && value == "默认" {
			value = ""
		}
		if err := s.Change(args[0], args[1], value); err != nil {
			return err
		}
		fmt.Fprintln(out, "已完成")
	default:
		fmt.Fprintln(out, adminHelp)
		return errors.New("命令不正确")
	}
	return nil
}

func stopped(reason string) string {
	if reason == "" {
		return ""
	}
	return "  [已停用：" + reason + "]"
}

// The website's admin page shows the same. Its backend asks here with a token only the two of them have.
func (s *Server) operator(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		token, _ := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		given, want := sha256.Sum256([]byte(token)), sha256.Sum256([]byte(s.AdminToken))
		if s.AdminToken == "" || subtle.ConstantTimeCompare(given[:], want[:]) != 1 {
			fail(w, 401, "unauthorized", "服务令牌无效")
			return
		}
		next(w, r)
	}
}

func (s *Server) adminOverview(w http.ResponseWriter, r *http.Request) {
	users, err := s.Store.Users()
	works, reports := []AdminWork(nil), []Report(nil)
	if err == nil {
		works, err = s.Store.Latest("", s.Public)
	}
	if err == nil {
		reports, err = s.Store.Reports()
	}
	if err != nil {
		broken(w, "overview", err)
		return
	}
	reply(w, 200, map[string]any{"users": users, "works": works, "reports": reports, "default_limit": s.Store.Limit})
}

func (s *Server) adminChange(w http.ResponseWriter, r *http.Request) {
	var in struct{ Action, ID, Value string }
	if json.NewDecoder(io.LimitReader(r.Body, 16<<10)).Decode(&in) != nil {
		fail(w, 400, "invalid_request", "请求格式不正确")
		return
	}
	err := s.Store.Change(in.Action, in.ID, in.Value)
	var no refusal
	if errors.As(err, &no) {
		fail(w, 422, "refused", no.Error())
		return
	}
	if err != nil {
		broken(w, "change", err)
		return
	}
	log.Printf("ADMIN %s %s", in.Action, in.ID)
	reply(w, 200, map[string]bool{"ok": true})
}
