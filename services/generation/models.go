package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
)

// The interface and agent tools read the same file, so limits cannot drift apart.
//
//go:embed models.json
var catalogFile []byte

type model struct {
	ID         string            `json:"id"`
	Kind       string            `json:"kind"`
	Label      string            `json:"label"`
	Default    bool              `json:"default"`
	// Backup is used when the default is not offered, e.g. without a PixVerse key.
	Backup bool `json:"backup"`
	Upstream   map[string]string `json:"upstream"`
	Ratios     []string          `json:"ratios"`
	Sizes      []string          `json:"sizes"`
	References map[string]int    `json:"references"`
	Duration   struct{ Min, Max int }
	Thinking   bool `json:"thinking"`
	Search     bool `json:"search"`
	// InfersTask: the model decides between reference, edit and extend by itself. Edits, extensions
	// and first or last frames then keep the shape of their input, and sound alone is accepted.
	InfersTask bool `json:"infersTask"`
	// API names the request shape: gemini, gpt-image, seedance, pixverse or seed-audio.
	API string `json:"api"`
	// RatiosBySize narrows the shapes per size when they differ, e.g. GPT Image 2 at 4K.
	RatiosBySize map[string][]string `json:"ratiosBySize"`
	// Qualities is a price tier the model takes besides its size, the first one unless the caller picks.
	Qualities      []string `json:"qualities"`
	DefaultQuality string   `json:"defaultQuality"`
	// Modes are the video modes it offers; all of text, reference and frames when empty.
	Modes []string `json:"modes"`
	// Prompt is how the prompt names a reference: numbered per kind ("Image 2") unless it says ref ("@ref3").
	Prompt string `json:"prompt"`
	// FollowsFrames: a video from frames keeps the first frame's shape, so its shape is auto.
	FollowsFrames bool `json:"followsFrames"`
	// Frames is how many pictures frames mode takes: a first and a last frame (2) unless it says 1.
	Frames int `json:"frames"`
	// FixedDuration: the length must be given; the model does not choose it.
	FixedDuration bool `json:"fixedDuration"`
	// ClipSeconds bounds each reference clip and all of them together.
	ClipSeconds int `json:"clipSeconds"`
}

var models = func() []model {
	var file struct{ Models []model }
	if err := json.Unmarshal(catalogFile, &file); err != nil {
		panic(err)
	}
	return file.Models
}()

// gateways cover what the configured gateway lacks: Volcengine for the newer Seedance and audio, PixVerse for its own model,
// 阿里云百炼 for transcripts.
var gateways = []string{"volcengine", "pixverse", "aliyun"}

// priced finds a model that has a price, or may be hidden: the catalog's and the one for transcripts.
func priced(id string) (model, bool) {
	for _, m := range append([]model{transcriber}, models...) {
		if m.ID == id {
			return m, true
		}
	}
	return model{}, false
}

// provider names the gateway that serves a model, or "" when none does. A gateway named for the model comes
// first, then the one configured for its kind, then the ones above. Only the configuration decides, never the
// outcome of a request.
func (c *Config) provider(m model) string {
	if slices.Contains(c.Hidden, m.ID) {
		return ""
	}
	preferred := map[string]string{"image": c.Image.Provider, "video": c.Video.Provider}[m.Kind]
	for _, name := range append([]string{c.Prefer[m.ID], preferred}, gateways...) {
		if only, limited := c.Only[name]; limited && !slices.Contains(only, m.Kind) {
			continue
		}
		if c.Keys[name] != "" && m.Upstream[name] != "" {
			return name
		}
	}
	return ""
}

func (s *service) enabled(kind string) bool {
	return slices.ContainsFunc(models, func(m model) bool { return m.Kind == kind && s.config.provider(m) != "" })
}

func (s *service) offered() []string {
	ids := []string{}
	for _, m := range models {
		if s.config.provider(m) != "" {
			ids = append(ids, m.ID)
		}
	}
	return ids
}

// find returns the default model of a kind when the caller names none, or its backup, or any offered one.
func (s *service) find(kind, id string) (model, *Failure) {
	if id == "" {
		for _, pick := range []func(model) bool{func(m model) bool { return m.Default }, func(m model) bool { return m.Backup }, func(model) bool { return true }} {
			for _, m := range models {
				if m.Kind == kind && pick(m) && s.config.provider(m) != "" {
					return m, nil
				}
			}
		}
		return model{}, invalid("当前生成服务未提供此类模型")
	}
	for _, m := range models {
		if m.Kind == kind && (m.ID == id || id == "" && m.Default) {
			if s.config.provider(m) == "" {
				break
			}
			return m, nil
		}
	}
	return model{}, invalid("当前生成服务未提供此模型")
}

// quality is the caller's tier, the model's default when none was picked, and "" for a model without tiers.
func (m model) quality(asked string) (string, *Failure) {
	if len(m.Qualities) == 0 {
		if asked != "" {
			return "", invalid(m.Label + " 不支持选择质量")
		}
		return "", nil
	}
	if asked == "" {
		if m.DefaultQuality != "" {
			return m.DefaultQuality, nil
		}
		return m.Qualities[0], nil
	}
	if !slices.Contains(m.Qualities, asked) {
		return "", invalid(m.Label + " 不支持质量 " + asked)
	}
	return asked, nil
}

func (m model) offers(mode string) bool { return len(m.Modes) == 0 || slices.Contains(m.Modes, mode) }

func (m model) check(ratio, size string, refs []reference) *Failure {
	if len(m.Ratios) > 0 && !slices.Contains(m.Ratios, ratio) {
		return invalid(m.Label + " 不支持画幅 " + ratio)
	}
	if !slices.Contains(m.Sizes, size) {
		return invalid(m.Label + " 不支持 " + size)
	}
	if shapes, narrowed := m.RatiosBySize[size]; narrowed && !slices.Contains(shapes, ratio) {
		return invalid(fmt.Sprintf("%s 的 %s 只支持画幅 %s", m.Label, size, strings.Join(shapes, "、")))
	}
	count := map[string]int{}
	for _, ref := range refs {
		count[ref.kind]++
	}
	for kind, n := range count {
		if n > m.References[kind] {
			return invalid(fmt.Sprintf("%s 最多引用 %d 份%s素材", m.Label, m.References[kind], map[string]string{"image": "图片", "video": "视频", "audio": "音频"}[kind]))
		}
	}
	return nil
}
