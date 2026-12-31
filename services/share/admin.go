package main

import (
	"errors"
	"fmt"
	"io"
	"strconv"
	"time"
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

// admin is what an operator runs on the server. The running service sees the changes at once.
func admin(s *Store, public string, args []string, out io.Writer) error {
	change := func(done, sql string, values ...any) error {
		r, err := s.db.Exec(sql, values...)
		if err != nil {
			return err
		}
		if n, err := r.RowsAffected(); err != nil || n == 0 {
			return errors.New("没有这个编号")
		}
		fmt.Fprintln(out, done)
		return nil
	}
	switch {
	case args[0] == "list" && len(args) <= 2:
		where, values := "ORDER BY updated_at DESC LIMIT 200", []any{}
		if len(args) == 2 {
			where, values = "WHERE user_id = ? "+where, []any{args[1]}
		}
		works, err := s.works(where, values...)
		if err != nil {
			return err
		}
		for _, w := range works {
			var name, blocked string
			s.db.QueryRow("SELECT name, blocked FROM users WHERE id = ?", w.UserID).Scan(&name, &blocked)
			// Names and titles are quoted, like reports below: other people wrote them.
			fmt.Fprintf(out, "%s/%s/  %s  %s  %q（%s）  %q", public, w.ID, date(w.UpdatedAt), size(w.Bytes), name, w.UserID, w.Title)
			if reason := first(blocked, w.Disabled); reason != "" {
				fmt.Fprintf(out, "  [已停用：%s]", reason)
			}
			fmt.Fprintln(out)
		}
		return nil
	case args[0] == "users" && len(args) == 1:
		rows, err := s.db.Query(`SELECT u.id, u.name, u.blocked, COALESCE(u.limit_bytes, ?), COUNT(w.id), COALESCE(SUM(w.bytes), 0) AS used
			FROM users u LEFT JOIN works w ON w.user_id = u.id GROUP BY u.id ORDER BY used DESC`, s.Limit)
		if err != nil {
			return err
		}
		defer rows.Close()
		var all int64
		for rows.Next() {
			var id, name, blocked string
			var limit, count, used int64
			if err := rows.Scan(&id, &name, &blocked, &limit, &count, &used); err != nil {
				return err
			}
			all += used
			fmt.Fprintf(out, "%s  %q  %d 个作品  %s / %s", id, name, count, size(used), size(limit))
			if blocked != "" {
				fmt.Fprintf(out, "  [已停用：%s]", blocked)
			}
			fmt.Fprintln(out)
		}
		fmt.Fprintln(out, "合计", size(all))
		return rows.Err()
	case args[0] == "reports" && len(args) == 1:
		rows, err := s.db.Query("SELECT work_id, reason, contact, created_at FROM reports ORDER BY id DESC LIMIT 200")
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var work, reason, contact string
			var at int64
			if err := rows.Scan(&work, &reason, &contact, &at); err != nil {
				return err
			}
			// Quoted: a stranger wrote it, and it goes to an operator's terminal.
			fmt.Fprintf(out, "%s  %s/%s/  %q  %q\n", date(at), public, work, reason, contact)
		}
		return rows.Err()
	case args[0] == "disable" && len(args) == 3 && args[2] != "":
		return change("已停用", "UPDATE works SET disabled = ? WHERE id = ?", args[2], args[1])
	case args[0] == "enable" && len(args) == 2:
		return change("已恢复", "UPDATE works SET disabled = '' WHERE id = ?", args[1])
	case args[0] == "block" && len(args) == 3 && args[2] != "":
		return change("已停用这个用户的全部作品", "UPDATE users SET blocked = ? WHERE id = ?", args[2], args[1])
	case args[0] == "unblock" && len(args) == 2:
		return change("已恢复", "UPDATE users SET blocked = '' WHERE id = ?", args[1])
	case args[0] == "limit" && len(args) == 3:
		if args[2] == "默认" {
			return change("已改回默认容量", "UPDATE users SET limit_bytes = NULL WHERE id = ?", args[1])
		}
		n, err := strconv.ParseInt(args[2], 10, 64)
		if err != nil || n < 0 {
			return errors.New("容量填 MB 数，或者填 默认")
		}
		return change("已设置", "UPDATE users SET limit_bytes = ? WHERE id = ?", n<<20, args[1])
	}
	fmt.Fprintln(out, adminHelp)
	return errors.New("命令不正确")
}
