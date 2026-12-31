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
	"net/http/httptrace"
	"regexp"
	"strconv"
	"strings"
	"sync/atomic"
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
	// PixVerse takes references as uploads of its own (pixverse.go). origins.pixverse names its China site.
	"pixverse": {"https://app-api.pixverse.ai", "", ""},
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
	// Detail is what the provider said, links removed, so the caller and its agent can see why.
	Detail string `json:"detail,omitempty"`
	status int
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
	// headers signs a request; Bearer unless the gateway wants its own.
	headers func(*http.Request, string)
}

var links = regexp.MustCompile(`https?://[^\s"'\\]+`)

// providerDetail keeps a provider's reply for the caller: signed links and data are replaced, the length is bounded.
func providerDetail(text string) string {
	text = strings.TrimSpace(links.ReplaceAllString(text, "[link]"))
	if len(text) > 2000 {
		text = strings.ToValidUTF8(text[:2000], "") + "…"
	}
	return text
}

// upstreamDetail names the provider's code and message when its reply has them, else the reply itself.
func upstreamDetail(status int, body []byte) string {
	var reply struct {
		Code    any    `json:"code"`
		Message string `json:"message"`
		Error   struct {
			Code    any    `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
		ResponseMetadata struct {
			Error struct {
				Code    string `json:"Code"`
				Message string `json:"Message"`
			} `json:"Error"`
		} `json:"ResponseMetadata"`
	}
	text := string(body)
	if json.Unmarshal(body, &reply) == nil {
		for _, pair := range [][2]any{{reply.Error.Code, reply.Error.Message}, {reply.ResponseMetadata.Error.Code, reply.ResponseMetadata.Error.Message}, {reply.Code, reply.Message}} {
			code, message := fmt.Sprint(pair[0]), pair[1].(string)
			if code == "<nil>" || code == "0" {
				code = ""
			}
			if code != "" || message != "" {
				text = strings.TrimSpace(code + ": " + message)
				break
			}
		}
	}
	return providerDetail(fmt.Sprintf("HTTP %d %s", status, text))
}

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
	path string
	body any // nil means GET
	// form is a ready multipart body, sent instead of JSON with its content type.
	form       []byte
	formType   string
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
	method, read := http.MethodPost, c.body == nil && c.form == nil
	var body io.Reader
	if read {
		method = http.MethodGet
	} else if c.form != nil {
		body = bytes.NewReader(c.form)
	} else {
		data, err := json.Marshal(c.body)
		if err != nil {
			return failed("请求内容无效")
		}
		body = bytes.NewReader(data)
	}
	var sendErr error
	// Nothing leaves before there is a connection, TLS included. Without one the provider never saw the request.
	var connected atomic.Bool
	ctx = httptrace.WithClientTrace(ctx, &httptrace.ClientTrace{GotConn: func(httptrace.GotConnInfo) { connected.Store(true) }})
	interrupted := func() *Failure {
		detail := ""
		if sendErr != nil {
			detail = providerDetail(sendErr.Error())
		}
		if read {
			return &Failure{Kind: "transient", Message: "查询任务时连接中断或超时", Detail: detail, status: 502}
		}
		if c.submission && !connected.Load() {
			return &Failure{Kind: "failed", Message: "连不上生成服务，请求没有发出，不扣费，可以重试", Detail: detail, status: 502}
		}
		reason := "生成服务响应中断"
		if ctx.Err() == context.DeadlineExceeded {
			reason = fmt.Sprintf("等待生成服务响应超过 %d 秒", int(c.timeout.Seconds()))
		}
		if c.submission {
			reason += "，未确认结果，未重复提交"
		}
		return &Failure{Kind: "failed", Message: reason, Uncertain: c.submission, Detail: detail, status: 502}
	}
	req, err := http.NewRequestWithContext(ctx, method, g.origin+c.path, body)
	if err != nil {
		return failed("请求地址无效")
	}
	if g.headers != nil {
		g.headers(req, g.key)
	} else {
		req.Header.Set("Authorization", "Bearer "+g.key)
	}
	req.Header.Set("Content-Type", "application/json")
	if c.form != nil {
		req.Header.Set("Content-Type", c.formType)
	}
	res, err := g.client.Do(req)
	if err != nil {
		sendErr = err
		return interrupted()
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode > 299 {
		// The provider's reason goes back too, without signed links, so whoever asked can tell what went wrong.
		raw, _ := io.ReadAll(io.LimitReader(res.Body, 16<<10))
		detail := upstreamDetail(res.StatusCode, raw)
		slog.Warn("upstream rejected", "path", c.path, "status", res.StatusCode, "detail", detail)
		busy := res.StatusCode == 408 || res.StatusCode == 429 || res.StatusCode >= 500
		// A used-up quota is not a rate limit: waiting does not help.
		quota := strings.Contains(strings.ToLower(detail), "quota")
		if read && busy && !quota {
			return &Failure{Kind: "transient", Message: "查询服务暂时不可用", RetryAfterMs: retryAfter(res.Header), Detail: detail, status: 502}
		}
		if res.StatusCode == 429 && !quota {
			wait := retryAfter(res.Header)
			if wait == 0 {
				wait = 30000
			}
			return &Failure{Kind: "limited", Message: "生成服务限流", RetryAfterMs: wait, Detail: detail, status: 429}
		}
		message := rejectionIn(raw)
		if message == "" && quota {
			message = "供应商额度已用完，请联系管理员"
		}
		if message == "" {
			message = fmt.Sprintf("生成服务返回 HTTP %d，未自动重新提交", res.StatusCode)
		}
		return &Failure{Kind: "failed", Message: message, Detail: detail,
			Uncertain: c.submission && !quota && (res.StatusCode >= 500 || res.StatusCode == 408), status: 502}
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
