package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"bohu/site/stats"
	"bohu/site/works"
)

const usage = `usage: site                              serve
       site admin list                   who may open the admin page
       site admin add|remove <email>     a user of this website
       site stats downloads <counts.json>  bring in what download-stats.py counted; may be repeated
` + works.Help

// command runs one of the above against the data folder, beside a running service or without one.
func command(dataDir string, args []string) error {
	switch {
	case len(args) > 1 && args[0] == "works":
		store, err := worksStore(dataDir)
		if err != nil {
			return err
		}
		defer store.Close()
		return works.Command(store, shareURL(), args[1:], os.Stdout)
	case len(args) == 2 && args[0] == "admin" && args[1] == "list":
		store, err := openStore(filepath.Join(dataDir, "site.sqlite"))
		if err != nil {
			return err
		}
		emails, err := store.Admins()
		if err == nil {
			fmt.Println(strings.Join(emails, "\n"))
		}
		return err
	case len(args) == 3 && args[0] == "admin" && (args[1] == "add" || args[1] == "remove"):
		store, err := openStore(filepath.Join(dataDir, "site.sqlite"))
		if err != nil {
			return err
		}
		found, err := store.SetAdmin(args[2], args[1] == "add")
		if err == nil && !found {
			return fmt.Errorf("no user with the email %s: they have to sign up on the website first", args[2])
		}
		return err
	case len(args) == 3 && args[0] == "stats" && args[1] == "downloads":
		raw, err := os.ReadFile(args[2])
		if err != nil {
			return err
		}
		rows, err := countedDownloads(raw)
		if err != nil {
			return err
		}
		counts, err := stats.Open(filepath.Join(dataDir, "stats.sqlite"))
		if err != nil {
			return err
		}
		defer counts.Close()
		var total int64
		for _, d := range rows {
			if err := counts.Raise(context.Background(), d.day, "download", d.os, d.version, d.n); err != nil {
				return err
			}
			total += d.n
		}
		fmt.Printf("%d downloads on %d lines\n", total, len(rows))
		return nil
	}
	return fmt.Errorf("%s", usage)
}

type downloadDay struct {
	day, os, version string
	n                int64
}

// countedDownloads reads "2026-12-31  mac      0.1.13": [clicks, whole files, parts, failed, sent to the CDN].
// A download is a whole file the server sent itself, or one sent on to the CDN.
func countedDownloads(raw []byte) ([]downloadDay, error) {
	var file struct {
		Totals map[string][]int64 `json:"totals"`
	}
	if err := json.Unmarshal(raw, &file); err != nil {
		return nil, err
	}
	var out []downloadDay
	for key, counts := range file.Totals {
		f := strings.Fields(key)
		if len(f) != 3 || len(counts) < 4 {
			return nil, fmt.Errorf("unexpected line %q", key)
		}
		n := counts[1]
		if len(counts) > 4 {
			n += counts[4]
		}
		if n > 0 {
			out = append(out, downloadDay{f[0], f[1], f[2], n})
		}
	}
	return out, nil
}
