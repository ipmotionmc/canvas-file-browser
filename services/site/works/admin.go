package works

import (
	"errors"
	"fmt"
	"io"
	"strings"
	"time"
	"unicode/utf8"
)

const Help = `       site works list [user]           what was published, the latest first
       site works users                 how much space everyone uses
       site works reports               what visitors reported
       site works disable <work> <why>  take a work offline; enable <work> brings it back
       site works block <user> <why>    all works of a person, who cannot publish any more; unblock <user>`

func date(at int64) string { return time.UnixMilli(at).Format("2006-01-02 15:04") }

type AdminUser struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Works   int    `json:"works"`
	Used    int64  `json:"used"`
	Limit   int64  `json:"limit"`
	Blocked string `json:"blocked,omitempty"`
	// Email is filled in by the website, which knows it.
	Email string `json:"email"`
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
		w.URL = public + place(w.ID)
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

// Refusal is a mistake of the operator, in words for them.
type Refusal string

func (r Refusal) Error() string { return string(r) }

// Change is everything an operator can do here. value is the reason. How much space people have is set in the
// quota center.
func (s *Store) Change(action, id, value string) error {
	value = strings.TrimSpace(value)
	var sql string
	switch action {
	case "disable", "block":
		if value == "" || utf8.RuneCountInString(value) > 200 {
			return Refusal("请写明原因，最多 200 个字")
		}
		sql = map[string]string{"disable": "UPDATE works SET disabled = ? WHERE id = ?", "block": "UPDATE users SET blocked = ? WHERE id = ?"}[action]
	case "enable":
		sql, value = "UPDATE works SET disabled = ? WHERE id = ?", ""
	case "unblock":
		sql, value = "UPDATE users SET blocked = ? WHERE id = ?", ""
	default:
		return Refusal("没有这个操作")
	}
	r, err := s.db.Exec(sql, value, id)
	if err != nil {
		return err
	}
	if n, err := r.RowsAffected(); err != nil || n == 0 {
		return Refusal("没有这个编号")
	}
	return nil
}

// Command is what an operator runs on the server. The running website sees the changes at once.
// Names, titles and reports are printed in quotes: other people wrote them.
func Command(s *Store, public string, args []string, out io.Writer) error {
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
			fmt.Fprintf(out, "%s  %s%s  %q  %q\n", date(r.CreatedAt), public, place(r.Work), r.Reason, r.Contact)
		}
	case (args[0] == "disable" || args[0] == "block") && len(args) == 3, (args[0] == "enable" || args[0] == "unblock") && len(args) == 2:
		if err := s.Change(args[0], args[1], arg(2)); err != nil {
			return err
		}
		fmt.Fprintln(out, "已完成")
	default:
		return errors.New("usage: site works …\n" + Help)
	}
	return nil
}

func stopped(reason string) string {
	if reason == "" {
		return ""
	}
	return "  [已停用：" + reason + "]"
}

// Overview is what the admin page shows.
type Overview struct {
	Users   []AdminUser `json:"users"`
	Works   []AdminWork `json:"works"`
	Reports []Report    `json:"reports"`
}

func (s *Store) Overview(public string) (o Overview, err error) {
	if o.Users, err = s.Users(); err != nil {
		return
	}
	if o.Works, err = s.Latest("", public); err != nil {
		return
	}
	o.Reports, err = s.Reports()
	return
}
