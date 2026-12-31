package main

import (
	"context"
	"encoding/base64"
	"io"
	"strings"
	"time"
)

type imageRequest struct {
	Prompt      string `json:"prompt"`
	Model       string `json:"model"`
	AspectRatio string `json:"aspectRatio"`
	ImageSize   string `json:"imageSize"`
	Thinking    bool   `json:"thinking"`
	Search      bool   `json:"search"`
	// Quality is the tier of a model that has them, e.g. low, medium or high for GPT Image 2.
	Quality string `json:"quality"`
	promptRefs
	model model
}

func (r *imageRequest) check(s *service, refs []reference) (bad *Failure) {
	if r.AspectRatio == "" {
		r.AspectRatio = "16:9"
	}
	if r.ImageSize == "" {
		r.ImageSize = "1K"
	}
	if bad = checkPrompt(r.Prompt); bad != nil {
		return bad
	}
	if r.model, bad = s.find("image", r.Model); bad != nil {
		return bad
	}
	if bad = r.model.check(r.AspectRatio, r.ImageSize, refs); bad != nil {
		return bad
	}
	if r.Quality, bad = r.model.quality(r.Quality); bad != nil {
		return bad
	}
	if r.Prompt, bad = r.render(r.model, r.Prompt, refs, false); bad != nil {
		return bad
	}
	if (r.Thinking && !r.model.Thinking) || (r.Search && !r.model.Search) {
		return invalid(r.model.Label + " 不支持这项参数")
	}
	total := int64(0)
	for _, ref := range refs {
		total += ref.size
	}
	if total > 30<<20 {
		return invalid("生图参考图片合计不超过 30 MB")
	}
	return nil
}

func (r reference) base64() (string, error) {
	file, err := r.open()
	if err != nil {
		return "", err
	}
	defer file.Close()
	data, err := io.ReadAll(file)
	return base64.StdEncoding.EncodeToString(data), err
}

func (s *service) image(ctx context.Context, r imageRequest, refs []reference) (any, *Failure) {
	if r.model.API == "gpt-image" {
		return s.gptImage(ctx, r, refs)
	}
	parts := []any{map[string]any{"text": "Generate an image based on the following description. Output only an image.\n\n" + r.Prompt}}
	for _, ref := range refs {
		data, err := ref.base64()
		if err != nil {
			return nil, failed("参考图片读取失败")
		}
		parts = append(parts, map[string]any{"inlineData": map[string]string{"mimeType": ref.mime, "data": data}})
	}
	size := map[string]string{"imageSize": r.ImageSize}
	if r.AspectRatio != "auto" {
		size["aspectRatio"] = r.AspectRatio
	}
	settings := map[string]any{"responseModalities": []string{"IMAGE"}, "candidateCount": 1, "imageConfig": size}
	if r.Thinking {
		settings["thinkingConfig"] = map[string]string{"thinkingLevel": "HIGH"}
	}
	body := map[string]any{"contents": []any{map[string]any{"role": "user", "parts": parts}}, "generationConfig": settings}
	if r.Search {
		body["tools"] = []any{map[string]any{"googleSearch": map[string]any{}}}
	}
	var response struct {
		Candidates []struct {
			Content struct {
				Parts []struct {
					Thought    bool `json:"thought"`
					InlineData *struct {
						MimeType string `json:"mimeType"`
						Data     string `json:"data"`
					} `json:"inlineData"`
					// Novita sometimes answers with a signed link instead of inline data.
					FileData *struct {
						FileURI string `json:"fileUri"`
					} `json:"fileData"`
				} `json:"parts"`
			} `json:"content"`
		} `json:"candidates"`
	}
	provider := s.config.provider(r.model)
	// The caller may disconnect after the request is billed. Let it finish and be logged.
	bad := s.gateway(provider).do(context.WithoutCancel(ctx), call{
		path:    "/v3/gemini-image/v1beta1/models/" + r.model.Upstream[provider] + ":generateContent",
		timeout: 7 * time.Minute, limit: 96 << 20, submission: true, body: body,
	}, &response)
	if bad != nil {
		return nil, bad
	}
	for _, candidate := range response.Candidates {
		for _, part := range candidate.Content.Parts {
			if part.Thought {
				continue
			}
			if part.FileData != nil && strings.HasPrefix(part.FileData.FileURI, "https://") {
				return map[string]string{"url": part.FileData.FileURI}, nil
			}
			if part.InlineData == nil || part.InlineData.Data == "" {
				continue
			}
			mime := part.InlineData.MimeType
			if mime == "" {
				mime = "image/png"
			}
			if mime == "image/png" || mime == "image/jpeg" || mime == "image/webp" {
				return map[string]string{"mime": mime, "data": part.InlineData.Data}, nil
			}
		}
	}
	return nil, failed("服务未返回图片，可能触发内容限制")
}
