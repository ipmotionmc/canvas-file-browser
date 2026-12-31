package works

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha1"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// Target tells the client where one file goes: a PUT of the bytes to this service, or a form with these
// fields and the file sent straight to the storage, which keeps large films off this server's line.
type Target struct {
	SHA256 string            `json:"sha256"`
	Ext    string            `json:"ext"`
	URL    string            `json:"url"`
	Fields map[string]string `json:"fields,omitempty"`
	Type   string            `json:"type"`
}

type Storage interface {
	// Target is where the client sends a blob. direct is this service's own address for it.
	Target(b Blob, direct string) Target
	// Check makes sure that a blob the client says it sent is there, whole and of the right type.
	Check(ctx context.Context, b Blob) error
	Open(ctx context.Context, key string) (io.ReadCloser, error)
	// Link is where a browser gets a film or a picture from, "" when this service sends it.
	Link(key string) string
	// Delete is fine with a file that is not there.
	Delete(ctx context.Context, key string) error
}

var errMissing = errors.New("the file has not arrived")

// StorageFromEnv is 七牛 when it is configured, else a folder on this machine.
func StorageFromEnv(dir string) (Storage, error) {
	q := &Qiniu{
		AccessKey: os.Getenv("QINIU_ACCESS_KEY"), SecretKey: os.Getenv("QINIU_SECRET_KEY"), Bucket: os.Getenv("QINIU_BUCKET"),
		Up: env("QINIU_UP_URL", "https://up-z0.qiniup.com"), RS: env("QINIU_RS_URL", "https://rs-z0.qiniuapi.com"),
		Download: strings.TrimRight(os.Getenv("QINIU_DOWNLOAD_URL"), "/"), Client: &http.Client{Timeout: 2 * time.Minute},
	}
	switch {
	case q.AccessKey == "" && q.SecretKey == "" && q.Bucket == "" && q.Download == "":
		return Disk(dir), os.MkdirAll(dir, 0o700)
	case q.AccessKey == "" || q.SecretKey == "" || q.Bucket == "" || q.Download == "":
		return nil, errors.New("set QINIU_ACCESS_KEY, QINIU_SECRET_KEY, QINIU_BUCKET and QINIU_DOWNLOAD_URL together, or none of them")
	}
	return q, nil
}

// ------------------------------------------------------------ this machine's disk

type Disk string

func (d Disk) String() string         { return "on disk in " + string(d) }
func (d Disk) path(key string) string { return filepath.Join(string(d), filepath.FromSlash(key)) }
func (d Disk) Link(string) string     { return "" }
func (d Disk) Target(b Blob, direct string) Target {
	return Target{SHA256: b.SHA256, Ext: b.Ext, URL: direct, Type: mimeOf(b.Ext)}
}
func (d Disk) Check(_ context.Context, b Blob) error {
	// Receiving it compared the content already.
	if info, err := os.Stat(d.path(b.Key)); err != nil || info.Size() != b.Size {
		return errMissing
	}
	return nil
}
func (d Disk) Open(_ context.Context, key string) (io.ReadCloser, error) { return os.Open(d.path(key)) }
func (d Disk) Delete(_ context.Context, key string) error {
	if err := os.Remove(d.path(key)); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

// ------------------------------------------------------------ 七牛云 Kodo

// Qiniu keeps the files in a private bucket. Browsers get them from its CDN through links that expire,
// so that a work taken offline does not stay reachable at an address someone kept.
type Qiniu struct {
	AccessKey, SecretKey, Bucket string
	Up, RS, Download             string
	Client                       *http.Client
}

func (q *Qiniu) String() string { return "in the 七牛 bucket " + q.Bucket }

func (q *Qiniu) sign(text string) string {
	mac := hmac.New(sha1.New, []byte(q.SecretKey))
	mac.Write([]byte(text))
	return q.AccessKey + ":" + base64.URLEncoding.EncodeToString(mac.Sum(nil))
}

func (q *Qiniu) entry(key string) string {
	return base64.URLEncoding.EncodeToString([]byte(q.Bucket + ":" + key))
}

func (q *Qiniu) Target(b Blob, _ string) Target {
	policy, _ := json.Marshal(map[string]any{
		"scope": q.Bucket + ":" + b.Key, "deadline": time.Now().Add(uploadLife).Unix(),
		// The token stays valid after publishing. It must not replace what was checked.
		"insertOnly": 1, "fsizeMin": b.Size, "fsizeLimit": b.Size,
	})
	encoded := base64.URLEncoding.EncodeToString(policy)
	return Target{SHA256: b.SHA256, Ext: b.Ext, URL: q.Up, Type: mimeOf(b.Ext), Fields: map[string]string{"key": b.Key, "token": q.sign(encoded) + ":" + encoded}}
}

// manage calls the bucket's administration, signed the way 七牛 calls "Qiniu".
func (q *Qiniu) manage(ctx context.Context, method, path string, out any) (int, error) {
	req, err := http.NewRequestWithContext(ctx, method, q.RS+path, nil)
	if err != nil {
		return 0, err
	}
	text := method + " " + req.URL.Path + "\nHost: " + req.URL.Host
	const form = "application/x-www-form-urlencoded"
	req.Header.Set("Content-Type", form)
	text += "\nContent-Type: " + form
	req.Header.Set("Authorization", "Qiniu "+q.sign(text+"\n\n"))
	res, err := q.Client.Do(req)
	if err != nil {
		return 0, err
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, 1<<16))
	if err != nil {
		return 0, err
	}
	if res.StatusCode != 200 {
		return res.StatusCode, fmt.Errorf("七牛 returned %d: %s", res.StatusCode, bytes.TrimSpace(data))
	}
	if out != nil {
		return 200, json.Unmarshal(data, out)
	}
	return 200, nil
}

const notThere = 612

func (q *Qiniu) Check(ctx context.Context, b Blob) error {
	var info struct {
		Size int64  `json:"fsize"`
		Type string `json:"mimeType"`
	}
	status, err := q.manage(ctx, http.MethodGet, "/stat/"+q.entry(b.Key), &info)
	if status == notThere {
		return errMissing
	}
	if err != nil {
		return err
	}
	if info.Size != b.Size {
		return errMissing
	}
	// The client names the type while uploading. Its word is not enough: a page called a picture would
	// run its scripts on the files' own host.
	if want := mimeOf(b.Ext); info.Type != want {
		_, err = q.manage(ctx, http.MethodPost, "/chgm/"+q.entry(b.Key)+"/mime/"+base64.URLEncoding.EncodeToString([]byte(want)), nil)
	}
	return err
}

func (q *Qiniu) Delete(ctx context.Context, key string) error {
	status, err := q.manage(ctx, http.MethodPost, "/delete/"+q.entry(key), nil)
	if status == notThere {
		return nil
	}
	return err
}

// Link is the same for an hour, so that browsers and the CDN can keep the file, and works for three to
// four: long enough to watch a film to its end.
func (q *Qiniu) Link(key string) string {
	link := q.Download + (&url.URL{Path: "/" + key}).EscapedPath() + "?e=" + fmt.Sprint(time.Now().Truncate(time.Hour).Add(4*time.Hour).Unix())
	return link + "&token=" + q.sign(link)
}

func (q *Qiniu) Open(ctx context.Context, key string) (io.ReadCloser, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, q.Link(key), nil)
	if err != nil {
		return nil, err
	}
	res, err := q.Client.Do(req)
	if err != nil {
		// Without the address: it is a link that works for hours, and errors go to the log.
		var at *url.Error
		if errors.As(err, &at) {
			err = at.Err
		}
		return nil, err
	}
	if res.StatusCode != 200 {
		res.Body.Close()
		return nil, fmt.Errorf("七牛 returned %d for a file", res.StatusCode)
	}
	return res.Body, nil
}

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}
