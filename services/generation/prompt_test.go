package main

import (
	"encoding/json"
	"os"
	"testing"
)

// The client renders the same cases the old way (tests/mediaPrompt.test.mts), so both stay word for word alike.
func TestPromptRendering(t *testing.T) {
	var file struct {
		Cases []struct {
			About, Template, Numbered, Ref string
			Notes                          []refNote
			Kinds                          []string
			Frames                         bool
		}
	}
	data, _ := os.ReadFile("testdata/prompts.json")
	if err := json.Unmarshal(data, &file); err != nil {
		t.Fatal(err)
	}
	for _, c := range file.Cases {
		refs := make([]reference, len(c.Kinds))
		for i, kind := range c.Kinds {
			refs[i] = reference{kind: kind}
		}
		p := promptRefs{Template: true, Notes: c.Notes}
		for dialect, want := range map[string]string{"": c.Numbered, "ref": c.Ref} {
			got, bad := p.render(model{Prompt: dialect}, c.Template, refs, c.Frames)
			if bad != nil || got != want {
				t.Errorf("%s (%q):\n got %q %v\nwant %q", c.About, dialect, got, bad, want)
			}
		}
	}
}

func TestPromptRenderingRefusesWhatDoesNotAddUp(t *testing.T) {
	image := []reference{{kind: "image"}}
	for about, c := range map[string]struct {
		p      promptRefs
		prompt string
		refs   []reference
	}{
		"a number past the files":  {promptRefs{Template: true, Notes: []refNote{{Name: "a.png"}}}, "看 ⟦2⟧", image},
		"notes for other files":    {promptRefs{Template: true}, "看 ⟦1⟧", image},
		"notes without a template": {promptRefs{Notes: []refNote{{Name: "a.png"}}}, "看", image},
		"a name across lines":      {promptRefs{Template: true, Notes: []refNote{{Name: "a\nb"}}}, "看 ⟦1⟧", image},
	} {
		if _, bad := c.p.render(model{}, c.prompt, c.refs, false); bad == nil {
			t.Errorf("%s: accepted", about)
		}
	}
	if got, _ := (promptRefs{}).render(model{}, "旧客户端的 Image 1", image, false); got != "旧客户端的 Image 1" {
		t.Errorf("an older client's prompt changed: %q", got)
	}
}
