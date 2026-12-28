package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"os"
	"strings"
	"sync"
	"time"
)

// assetCache remembers reviewed references by content, so the same character sheet is not uploaded and
// reviewed again for every shot. The gateway is still asked whether the asset is active before each use.
type assetCache struct {
	mu   sync.Mutex
	path string
	ids  map[string]string
}

func newAssetCache(path string) *assetCache {
	c := &assetCache{path: path, ids: map[string]string{}}
	if path == "" {
		return c
	}
	if data, err := os.ReadFile(path); err == nil && json.Unmarshal(data, &c.ids) != nil {
		slog.Warn("asset cache is unreadable and starts empty", "path", path)
		c.ids = map[string]string{}
	}
	return c
}

func (c *assetCache) get(key string) string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.ids[key]
}

func (c *assetCache) set(key, id string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if id == "" {
		delete(c.ids, key)
	} else {
		c.ids[key] = id
	}
	if c.path == "" {
		return
	}
	data, _ := json.Marshal(c.ids)
	if err := os.WriteFile(c.path+".tmp", data, 0o600); err == nil {
		err = os.Rename(c.path+".tmp", c.path)
		if err != nil {
			slog.Warn("asset cache was not saved", "error", err)
		}
	} else {
		slog.Warn("asset cache was not saved", "error", err)
	}
}

func (r reference) digest() (string, error) {
	file, err := r.open()
	if err != nil {
		return "", err
	}
	defer file.Close()
	hash := sha256.New()
	_, err = io.Copy(hash, file)
	return hex.EncodeToString(hash.Sum(nil)), err
}

func (s *service) upload(ctx context.Context, ref reference) (string, *Failure) {
	file, err := ref.open()
	if err != nil {
		return "", failed("参考素材读取失败")
	}
	defer file.Close()
	key := "canvas-media-temporary/" + randomName() + extensions[ref.mime]
	if err := s.bucket.send(ctx, "PUT", key, ref.mime, file, ref.size); err != nil {
		detail := providerDetail(err.Error())
		slog.Warn("reference upload failed", "error", detail)
		return key, &Failure{Kind: "failed", Message: "参考素材上传失败，尚未提交生成", Detail: detail, status: 502}
	}
	return key, nil
}

func (s *service) remove(ctx context.Context, keys ...string) {
	for _, key := range keys {
		ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 20*time.Second)
		if err := s.bucket.send(ctx, "DELETE", key, "", nil, 0); err != nil {
			slog.Warn("temporary reference was not deleted", "key", key)
		}
		cancel()
	}
}

// attach prepares references for Ark, which has no asset registry. Pictures and recordings travel inside the
// request while they fit in the budget. A video, or anything beyond it, becomes a link that lasts a day.
// The caller deletes the uploaded files, also after a failure.
func (s *service) attach(ctx context.Context, refs []reference, inline int64, progress func(string)) (links, uploaded []string, bad *Failure) {
	for i, ref := range refs {
		if ref.kind != "video" && ref.size <= inline {
			inline -= ref.size
			data, err := ref.base64()
			if err != nil {
				return nil, uploaded, failed("参考素材读取失败")
			}
			format := strings.TrimPrefix(extensions[ref.mime], ".")
			if format == "jpg" {
				format = "jpeg"
			}
			links = append(links, "data:"+ref.kind+"/"+format+";base64,"+data)
			continue
		}
		if !s.config.Storage.ready() {
			return nil, uploaded, &Failure{Kind: "failed", Message: "参考视频需要在生成服务配置 storage", status: 503}
		}
		progress(fmt.Sprintf("上传参考素材 %d/%d", i+1, len(refs)))
		key, bad := s.upload(ctx, ref)
		if key != "" {
			uploaded = append(uploaded, key)
		}
		if bad != nil {
			return nil, uploaded, bad
		}
		links = append(links, s.bucket.url("GET", key, 24*time.Hour))
	}
	return links, uploaded, nil
}

// stage registers every reference and returns asset:// links in order. Files live in the bucket only until
// the gateway has ingested them, and cleanup finishes before the paid submission.
func (s *service) stage(ctx context.Context, provider string, refs []reference, progress func(string)) ([]string, *Failure) {
	if len(refs) == 0 {
		return nil, nil
	}
	if !s.config.Storage.ready() {
		return nil, &Failure{Kind: "failed", Message: "参考模式需要在生成服务配置 storage", status: 503}
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	links := make([]string, len(refs))
	var mu sync.Mutex
	var first *Failure
	done := 0
	progress(fmt.Sprintf("上传并审核参考素材 0/%d", len(refs)))
	var group sync.WaitGroup
	slots := make(chan struct{}, 4)
	for i, ref := range refs {
		group.Add(1)
		go func() {
			defer group.Done()
			slots <- struct{}{}
			defer func() { <-slots }()
			link, bad := s.asset(ctx, provider, ref)
			mu.Lock()
			defer mu.Unlock()
			if bad != nil {
				if first == nil {
					first = bad
					cancel()
				}
				return
			}
			links[i] = link
			done++
			progress(fmt.Sprintf("上传并审核参考素材 %d/%d", done, len(refs)))
		}()
	}
	group.Wait()
	return links, first
}

type assetReply struct {
	Result struct {
		ID     string `json:"Id"`
		Status string `json:"Status"`
	} `json:"Result"`
	ResponseMetadata struct {
		Error struct {
			Code string `json:"Code"`
		} `json:"Error"`
	} `json:"ResponseMetadata"`
}

func (s *service) assetAction(ctx context.Context, provider, name string, body any) (assetReply, *Failure) {
	var r assetReply
	bad := s.gateway(provider).do(ctx, call{path: routes[provider].assets + "?Version=2024-01-01&Action=" + name, body: body}, &r)
	if bad == nil && r.ResponseMetadata.Error.Code != "" {
		slog.Warn("asset rejected", "action", name, "code", r.ResponseMetadata.Error.Code)
		reason := rejectionReason(r.ResponseMetadata.Error.Code)
		if reason == "" {
			reason = "参考素材登记失败，请检查格式、尺寸和时长"
		}
		bad = failed(reason + "，尚未提交视频生成")
	}
	return r, bad
}

func (s *service) asset(ctx context.Context, provider string, ref reference) (string, *Failure) {
	digest, err := ref.digest()
	if err != nil {
		return "", failed("参考素材读取失败")
	}
	cacheKey := provider + ":" + ref.kind + ":" + digest
	if id := s.assets.get(cacheKey); id != "" {
		if state, bad := s.assetAction(ctx, provider, "GetAsset", map[string]string{"Id": id}); bad == nil && state.Result.Status == "Active" {
			return "asset://" + id, nil
		}
		s.assets.set(cacheKey, "")
	}
	key, bad := s.upload(ctx, ref)
	if key != "" {
		defer s.remove(ctx, key)
	}
	if bad != nil {
		return "", bad
	}
	created, bad := s.assetAction(ctx, provider, "CreateAsset", map[string]string{
		"URL": s.bucket.url("GET", key, time.Hour), "AssetType": strings.ToUpper(ref.kind[:1]) + ref.kind[1:], "Name": "canvas-" + randomName()})
	if bad != nil {
		return "", bad
	}
	if created.Result.ID == "" {
		return "", failed("参考素材登记失败，尚未提交视频生成")
	}
	for i := 0; i < 90; i++ {
		state, bad := s.assetAction(ctx, provider, "GetAsset", map[string]string{"Id": created.Result.ID})
		if bad != nil {
			return "", bad
		}
		switch state.Result.Status {
		case "Active":
			s.assets.set(cacheKey, created.Result.ID)
			return "asset://" + created.Result.ID, nil
		case "Failed":
			return "", failed("参考素材审核未通过，尚未提交视频生成")
		}
		select {
		case <-ctx.Done():
			return "", failed("已停止，尚未提交视频生成")
		case <-time.After(s.pollInterval):
		}
	}
	return "", failed("参考素材审核超时，尚未提交视频生成")
}
