package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"math"
	"net/http"
	"regexp"
	"strconv"
	"time"
)

// Each model is paired with its gateway, asset registry and key. A paid request
// is never retried and never falls over to the other gateway.
type route struct{ origin, tasks, assets string }

var routes = map[string]route{
	"novita": {"https://api.novita.ai", "/v3/bytedance/contents/generations/tasks", "/v3/synthetic/bytedance/ark"},
	"ppio":   {"https://api.ppio.com", "/v3/bytedance-cn/metered/contents/generations/tasks", "/v3/synthetic-cn/bytedance/ark"},
	// Ark itself needs no asset registry: references are embedded or linked.
	"volcengine": {"https://ark.cn-beijing.volces.com", "/api/v3/contents/generations/tasks", ""},
}

// Failure is the only error shape callers see. Kind tells the client what it may do:
// limited: not accepted, wait. transient: a read failed, retry it. failed: do not retry.
type Failure struct {
	Kind    string `json:"kind"`
	Message string `json:"message"`
	// Code names a reason the client acts on: insufficient_media_credits, unauthorized.
	Code         string `json:"code,omitempty"`
	Uncertain    bool   `json:"uncertain,omitempty"`
	RetryAfterMs int64  `json:"retryAfterMs,omitempty"`
	status       int
}

func (f *Failure) Error() string { return f.Message }

func failed(message string) *Failure { return &Failure{Kind: "failed", Message: message, status: 502} }
func invalid(message string) *Failure {
	return &Failure{Kind: "failed", Message: message, status: 400}
}

type gateway struct {
	client *http.Client
	origin string
	key    string
}

var links = regexp.MustCompile(`https?://[^\s"'\\]+`)

func retryAfter(header http.Header) int64 {
	value := header.Get("Retry-After")
	if seconds, err := strconv.ParseFloat(value, 64); err == nil && seconds > 0 {
		return int64(math.Min(seconds, 3600) * 1000)
	}
	if at, err := http.ParseTime(value); err == nil {
		if wait := time.Until(at).Milliseconds(); wait > 0 {
			return wait
		}
	}
	return 0
}

type call struct {
	path       string
	body       any // nil means GET
	timeout    time.Duration
	limit      int64
	submission bool // billed: an unknown outcome is reported, never repeated
}

func (g gateway) do(ctx context.Context, c call, out any) *Failure {
	if g.key == "" {
		return &Failure{Kind: "failed", Message: "生成服务未配置此供应商的密钥", status: 503}
	}
	if c.timeout == 0 {
		c.timeout = time.Minute
	}
	if c.limit == 0 {
		c.limit = 1 << 20
	}
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()
	method, read := http.MethodPost, c.body == nil
	var body io.Reader
	if read {
		method = http.MethodGet
	} else {
		data, err := json.Marshal(c.body)
		if err != nil {
			return failed("请求内容无效")
		}
		body = bytes.NewReader(data)
	}
	interrupted := func() *Failure {
		if read {
			return &Failure{Kind: "transient", Message: "查询任务时连接中断或超时", status: 502}
		}
		reason := "生成服务响应中断"
		if ctx.Err() == context.DeadlineExceeded {
			reason = fmt.Sprintf("等待生成服务响应超过 %d 秒", int(c.timeout.Seconds()))
		}
		if c.submission {
			reason += "，未确认结果，未重复提交"
		}
		return &Failure{Kind: "failed", Message: reason, Uncertain: c.submission, status: 502}
	}
	req, err := http.NewRequestWithContext(ctx, method, g.origin+c.path, body)
	if err != nil {
		return failed("请求地址无效")
	}
	req.Header.Set("Authorization", "Bearer "+g.key)
	req.Header.Set("Content-Type", "application/json")
	res, err := g.client.Do(req)
	if err != nil {
		return interrupted()
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode > 299 {
		// The reason stays in the server log. It may quote a signed link.
		detail, _ := io.ReadAll(io.LimitReader(res.Body, 16<<10))
		slog.Warn("upstream rejected", "path", c.path, "status", res.StatusCode, "detail", links.ReplaceAllString(string(detail[:min(len(detail), 1000)]), "[link]"))
		busy := res.StatusCode == 408 || res.StatusCode == 429 || res.StatusCode >= 500
		if read && busy {
			return &Failure{Kind: "transient", Message: "查询服务暂时不可用", RetryAfterMs: retryAfter(res.Header), status: 502}
		}
		if res.StatusCode == 429 {
			wait := retryAfter(res.Header)
			if wait == 0 {
				wait = 30000
			}
			return &Failure{Kind: "limited", Message: "生成服务限流", RetryAfterMs: wait, status: 429}
		}
		if reason := rejectionIn(detail); reason != "" {
			return failed(reason)
		}
		return &Failure{Kind: "failed", Message: fmt.Sprintf("生成服务返回 HTTP %d，未自动重新提交", res.StatusCode),
			Uncertain: c.submission && (res.StatusCode >= 500 || res.StatusCode == 408), status: 502}
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, c.limit+1))
	if err != nil {
		return interrupted()
	}
	if len(data) == 0 || int64(len(data)) > c.limit {
		return &Failure{Kind: "failed", Message: "生成服务响应为空或超过大小限制", Uncertain: c.submission, status: 502}
	}
	if json.Unmarshal(data, out) != nil {
		return &Failure{Kind: "failed", Message: "生成服务响应格式无效", Uncertain: c.submission, status: 502}
	}
	return nil
}
