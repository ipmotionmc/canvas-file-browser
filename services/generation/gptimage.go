package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"fmt"
	"io"
	"math"
	"mime/multipart"
	"net/textproto"
	"strconv"
	"strings"
	"time"
)

// GPT Image models take any width and height within limits, so a size names an area and the shape decides
// the sides: 1K about one megapixel, 2K about four, 4K the most the model makes.
var gptImageArea = map[string]float64{"1K": 1024 * 1024, "2K": 2048 * 2048, "4K": 8_294_400}

const (
	gptImageMaxSide   = 3840
	gptImageMaxPixels = 8_294_400
	gptImageMinPixels = 655_360
)

// gptImageSize is the width and height for a shape and size: multiples of 16, the long side at most 3840,
// within the pixel range, and no longer than 3:1.
func gptImageSize(ratio, size string) (string, *Failure) {
	area, ok := gptImageArea[size]
	w, h, err := splitRatio(ratio)
	if !ok || err != nil {
		return "", invalid("GPT Image 不支持这个尺寸或画幅")
	}
	r := w / h
	if r > 3 || r < 1.0/3 {
		return "", invalid("GPT Image 的画幅长短边之比不能超过 3:1")
	}
	width, height := math.Sqrt(area*r), math.Sqrt(area/r)
	if long := math.Max(width, height); long > gptImageMaxSide {
		width, height = width*gptImageMaxSide/long, height*gptImageMaxSide/long
	}
	round := func(v float64) int { return int(math.Floor(v/16)) * 16 }
	x, y := round(width), round(height)
	for x*y > gptImageMaxPixels {
		if x >= y {
			x -= 16
		} else {
			y -= 16
		}
	}
	if x*y < gptImageMinPixels {
		return "", invalid("GPT Image 的尺寸过小")
	}
	return fmt.Sprintf("%dx%d", x, y), nil
}

func splitRatio(ratio string) (float64, float64, error) {
	a, b, found := strings.Cut(ratio, ":")
	w, err1 := strconv.ParseFloat(a, 64)
	h, err2 := strconv.ParseFloat(b, 64)
	if !found || err1 != nil || err2 != nil || w <= 0 || h <= 0 {
		return 0, 0, fmt.Errorf("bad ratio %q", ratio)
	}
	return w, h, nil
}

// gptImage draws through the gateway's OpenAI-compatible image routes: generations without references,
// edits with them. One picture per call; the answer is inline PNG.
func (s *service) gptImage(ctx context.Context, r imageRequest, refs []reference) (any, *Failure) {
	size, bad := gptImageSize(r.AspectRatio, r.ImageSize)
	if bad != nil {
		return nil, bad
	}
	provider := s.config.provider(r.model)
	fields := map[string]string{"model": r.model.Upstream[provider], "prompt": r.Prompt, "size": size, "quality": r.Quality, "n": "1", "output_format": "png"}
	c := call{timeout: 7 * time.Minute, limit: 96 << 20, submission: true}
	if len(refs) == 0 {
		body := map[string]any{"n": 1}
		for k, v := range fields {
			if k != "n" {
				body[k] = v
			}
		}
		c.path, c.body = "/openai/v1/images/generations", body
	} else {
		var form bytes.Buffer
		w := multipart.NewWriter(&form)
		for _, k := range []string{"model", "prompt", "size", "quality", "n", "output_format"} {
			w.WriteField(k, fields[k])
		}
		for i, ref := range refs {
			file, err := ref.open()
			if err != nil {
				return nil, failed("参考图片读取失败")
			}
			header := textproto.MIMEHeader{}
			header.Set("Content-Disposition", fmt.Sprintf(`form-data; name="image[]"; filename="image-%d%s"`, i+1, extensions[ref.mime]))
			header.Set("Content-Type", ref.mime)
			part, _ := w.CreatePart(header)
			_, err = io.Copy(part, file)
			file.Close()
			if err != nil {
				return nil, failed("参考图片读取失败")
			}
		}
		w.Close()
		c.path, c.form, c.formType = "/openai/v1/images/edits", form.Bytes(), w.FormDataContentType()
	}
	var response struct {
		Data []struct {
			B64JSON string `json:"b64_json"`
			URL     string `json:"url"`
		} `json:"data"`
	}
	// The caller may disconnect after the request is billed. Let it finish and be logged.
	if bad := s.gateway(provider).do(context.WithoutCancel(ctx), c, &response); bad != nil {
		return nil, bad
	}
	for _, picture := range response.Data {
		if strings.HasPrefix(picture.URL, "https://") {
			return map[string]string{"url": picture.URL}, nil
		}
		if picture.B64JSON != "" {
			if _, err := base64.StdEncoding.DecodeString(picture.B64JSON[:min(len(picture.B64JSON), 4096)/4*4]); err != nil {
				return nil, &Failure{Kind: "failed", Message: "生成服务返回的图片无效", Uncertain: true, status: 502}
			}
			return map[string]string{"mime": "image/png", "data": picture.B64JSON}, nil
		}
	}
	return nil, failed("服务未返回图片，可能触发内容限制")
}
