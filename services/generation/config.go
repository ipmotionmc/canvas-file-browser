package main

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"regexp"
	"slices"
	"strings"

	"gopkg.in/yaml.v3"
)

type Config struct {
	Listen  string   `yaml:"listen"`
	Clients []Client `yaml:"clients"`
	Image   struct {
		Provider string `yaml:"provider"`
	} `yaml:"image"`
	Video struct {
		Provider string `yaml:"provider"`
	} `yaml:"video"`
	Keys map[string]string `yaml:"keys"`
	// Prefer names the gateway for one model when several have it, e.g. gpt-image-2: novita.
	Prefer map[string]string `yaml:"prefer"`
	// Origins replaces a gateway's address, e.g. pixverse: https://app-api.pixverseai.cn for a China account.
	Origins map[string]string `yaml:"origins"`
	// Only limits a key to some kinds, such as a Volcengine key that pays for audio and nothing else.
	// A provider not listed serves every kind it has.
	Only map[string][]string `yaml:"only"`
	// Hidden models are never offered, such as ones the provider account has not activated.
	Hidden  []string `yaml:"hidden"`
	Storage Storage  `yaml:"storage"`
	// AssetCache keeps reviewed reference IDs across restarts. Empty keeps them in memory.
	AssetCache string `yaml:"assetCache"`
	Limits     struct {
		Concurrent int `yaml:"concurrent"`
	} `yaml:"limits"`
	// Accounts lets signed-in 唐伯虎 users pay with their media credits; Prices says how much.
	Accounts Accounts `yaml:"accounts"`
	Prices   Prices   `yaml:"prices"`
}

// Client is one caller. The daily limits bound the cost of a leaked token.
type Client struct {
	Name             string `yaml:"name"`
	Token            string `yaml:"token"`
	DailyImages      int    `yaml:"dailyImages"`
	DailyVideos      int    `yaml:"dailyVideos"`
	DailyAudio       int    `yaml:"dailyAudio"`
	DailyTranscripts int    `yaml:"dailyTranscripts"`
	device           string // a signed-in user's device token, who pays with media credits
}

type Storage struct {
	AccountID       string `yaml:"accountId"`
	AccessKeyID     string `yaml:"accessKeyId"`
	SecretAccessKey string `yaml:"secretAccessKey"`
	Bucket          string `yaml:"bucket"`
}

func (s Storage) ready() bool {
	return s.AccountID != "" && s.AccessKeyID != "" && s.SecretAccessKey != "" && s.Bucket != ""
}

func loadConfig(path string) (*Config, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var c Config
	decoder := yaml.NewDecoder(bytes.NewReader(data))
	decoder.KnownFields(true) // A misspelled key must not silently disable a limit.
	if err := decoder.Decode(&c); err != nil {
		return nil, fmt.Errorf("配置格式错误: %w", err)
	}
	return &c, c.validate()
}

func (c *Config) validate() error {
	if c.Listen == "" {
		c.Listen = ":8080"
	}
	if c.Limits.Concurrent <= 0 {
		c.Limits.Concurrent = 4
	}
	if len(c.Clients) == 0 && !c.Accounts.on() {
		return errors.New("clients 至少需要一个调用方，或者配置 accounts 让唐伯虎账号付费")
	}
	if c.Accounts.on() {
		if !regexp.MustCompile(`^https?://`).MatchString(c.Accounts.URL) {
			return errors.New("accounts.url 须以 http:// 或 https:// 开头")
		}
		c.Accounts.URL = strings.TrimRight(c.Accounts.URL, "/")
		if len(c.Accounts.Token) < 32 || strings.ContainsAny(c.Accounts.Token, " \t\r\n") {
			return errors.New("accounts.token 不少于 32 位")
		}
	}
	for _, id := range c.Hidden {
		if _, known := priced(id); !known {
			return fmt.Errorf("hidden 里的模型 %s 不存在", id)
		}
	}
	for name, origin := range c.Origins {
		if _, known := routes[name]; !known {
			return fmt.Errorf("origins.%s 不是已知的供应商", name)
		}
		if !regexp.MustCompile(`^https://[\w.-]+(:\d+)?$`).MatchString(origin) {
			return fmt.Errorf("origins.%s 须是 https:// 加域名，不带路径", name)
		}
	}
	for id, name := range c.Prefer {
		i := slices.IndexFunc(models, func(m model) bool { return m.ID == id })
		if i < 0 {
			return fmt.Errorf("prefer 里的模型 %s 不存在", id)
		}
		if models[i].Upstream[name] == "" {
			return fmt.Errorf("prefer.%s：%s 不提供这个模型", id, name)
		}
	}
	for name, kinds := range c.Only {
		if _, known := c.Keys[name]; !known {
			return fmt.Errorf("only.%s 不是 keys 里的供应商", name)
		}
		for _, kind := range kinds {
			if kind != "image" && kind != "video" && kind != "audio" {
				return fmt.Errorf("only.%s 只能填 image、video、audio", name)
			}
		}
	}
	for id, sizes := range c.Prices {
		m, known := priced(id)
		if !known {
			return fmt.Errorf("prices 里的模型 %s 不存在", id)
		}
		for size, n := range sizes {
			if n < 0 {
				return fmt.Errorf("prices.%s.%s 不能为负数", id, size)
			}
			// Audio used to be one price per request under "*". Read as a minute it would undercharge.
			if m.Kind == "transcript" && size != "text" {
				return fmt.Errorf("prices.%s 按分钟计价，键只能是 text", id)
			}
			if m.Kind == "audio" && size != "text" && size != "video" {
				return fmt.Errorf("prices.%s 按分钟计价，键只能是 text 或 video", id)
			}
		}
	}
	names, tokens := map[string]bool{}, map[string]bool{}
	for _, client := range c.Clients {
		if !regexp.MustCompile(`^[\w-]{1,64}$`).MatchString(client.Name) || names[client.Name] {
			return errors.New("clients.name 需唯一，只能包含字母、数字、下划线和短横线")
		}
		if len(client.Token) < 24 || strings.ContainsAny(client.Token, " \t\r\n") || tokens[client.Token] {
			return fmt.Errorf("%s 的 token 需唯一且不少于 24 位", client.Name)
		}
		names[client.Name], tokens[client.Token] = true, true
	}
	for _, name := range []*string{&c.Image.Provider, &c.Video.Provider} {
		if *name == "" {
			*name = "ppio"
		}
	}
	if !slices.Contains([]string{"ppio", "novita"}, c.Image.Provider) {
		return errors.New("image.provider 仅支持 ppio 或 novita")
	}
	if !slices.Contains([]string{"ppio", "novita", "volcengine"}, c.Video.Provider) {
		return errors.New("video.provider 仅支持 ppio、novita 或 volcengine")
	}
	for name := range c.Keys {
		if _, ok := routes[name]; !ok {
			return errors.New("keys 仅支持 ppio、novita、volcengine、pixverse 和 aliyun")
		}
	}
	s := c.Storage
	if s != (Storage{}) && !s.ready() {
		return errors.New("storage 的四项配置需要同时填写")
	}
	return nil
}
