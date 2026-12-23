package main

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

type bucket struct {
	config Storage
	client *http.Client
	origin string // tests only
}

var storageOrigin string // set only by the dev build

func sign(key []byte, text string) []byte {
	mac := hmac.New(sha256.New, key)
	mac.Write([]byte(text))
	return mac.Sum(nil)
}

// presign implements AWS Signature Version 4 query signing for one path-style object.
func presign(method, origin, path, region string, s Storage, expires time.Duration, now time.Time) string {
	base, _ := url.Parse(origin)
	stamp, day := now.UTC().Format("20060102T150405Z"), now.UTC().Format("20060102")
	scope := day + "/" + region + "/s3/aws4_request"
	query := fmt.Sprintf("X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=%s&X-Amz-Date=%s&X-Amz-Expires=%d&X-Amz-SignedHeaders=host",
		url.QueryEscape(s.AccessKeyID+"/"+scope), stamp, int(expires.Seconds()))
	canonical := strings.Join([]string{method, path, query, "host:" + base.Host + "\n", "host", "UNSIGNED-PAYLOAD"}, "\n")
	hash := sha256.Sum256([]byte(canonical))
	key := sign(sign(sign(sign([]byte("AWS4"+s.SecretAccessKey), day), region), "s3"), "aws4_request")
	signature := hex.EncodeToString(sign(key, "AWS4-HMAC-SHA256\n"+stamp+"\n"+scope+"\n"+hex.EncodeToString(hash[:])))
	return origin + path + "?" + query + "&X-Amz-Signature=" + signature
}

func (b bucket) url(method, key string, expires time.Duration) string {
	origin := b.origin
	if origin == "" {
		origin = storageOrigin
	}
	if origin == "" {
		origin = "https://" + b.config.AccountID + ".r2.cloudflarestorage.com"
	}
	return presign(method, origin, "/"+b.config.Bucket+"/"+key, "auto", b.config, expires, time.Now())
}

func (b bucket) send(ctx context.Context, method, key, mime string, body io.Reader, size int64) error {
	req, err := http.NewRequestWithContext(ctx, method, b.url(method, key, 15*time.Minute), body)
	if err != nil {
		return err
	}
	if body != nil {
		req.ContentLength = size
		req.Header.Set("Content-Type", mime)
	}
	res, err := b.client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	io.Copy(io.Discard, io.LimitReader(res.Body, 1<<16))
	if res.StatusCode > 299 {
		return fmt.Errorf("storage returned %d", res.StatusCode)
	}
	return nil
}

func randomName() string {
	data := make([]byte, 16)
	rand.Read(data)
	return hex.EncodeToString(data)
}
