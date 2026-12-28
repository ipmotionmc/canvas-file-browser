package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"slices"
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
}

var models = func() []model {
	var file struct{ Models []model }
	if err := json.Unmarshal(catalogFile, &file); err != nil {
		panic(err)
	}
	return file.Models
}()

// provider names the gateway that serves a model, or "" when none does. The configured gateway comes first
// and Volcengine covers the models it lacks. Only the configuration decides, never the outcome of a request.
func (c *Config) provider(m model) string {
	if slices.Contains(c.Hidden, m.ID) {
		return ""
	}
	preferred := map[string]string{"image": c.Image.Provider, "video": c.Video.Provider}[m.Kind]
	for _, name := range []string{preferred, "volcengine"} {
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

// find returns the default model of a kind when the caller names none.
func (s *service) find(kind, id string) (model, *Failure) {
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

func (m model) check(ratio, size string, refs []reference) *Failure {
	if len(m.Ratios) > 0 && !slices.Contains(m.Ratios, ratio) {
		return invalid(m.Label + " 不支持画幅 " + ratio)
	}
	if !slices.Contains(m.Sizes, size) {
		return invalid(m.Label + " 不支持 " + size)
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
