package main

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"unicode"
)

// Each model has its own way to name a reference in the prompt. A client that marks the references it
// mentions (⟦n⟧ for the nth attached file) lets this service say it the model's way, so a new model needs no
// client release. A client that does not sends the prompt as the model should read it.
type promptRefs struct {
	Template bool      `json:"template"`
	Notes    []refNote `json:"notes"`
}

// refNote is what the user called an attached file, in attachment order.
type refNote struct {
	Name    string `json:"name"`
	Purpose string `json:"purpose,omitempty"`
}

var mention = regexp.MustCompile(`⟦(\d{1,3})⟧`)

var kindLabels = map[string]string{"image": "Image", "video": "Video", "audio": "Audio"}

// render turns a marked prompt into what the model reads. Frames are named as frames whatever the model.
func (p promptRefs) render(m model, prompt string, refs []reference, frames bool) (string, *Failure) {
	if !p.Template {
		if len(p.Notes) > 0 {
			return "", invalid("提示词未标记引用，却附带了素材说明")
		}
		return prompt, nil
	}
	if len(p.Notes) != len(refs) {
		return "", invalid("素材说明与附带的素材数量不一致")
	}
	for _, note := range p.Notes {
		if strings.TrimSpace(note.Name) == "" || len(note.Name) > 1000 || len(note.Purpose) > 500 || strings.ContainsAny(note.Name+note.Purpose, "\r\n") {
			return "", invalid("素材说明无效")
		}
	}
	name := func(i int) string {
		if frames {
			return []string{"the first frame", "the last frame"}[min(i, 1)]
		}
		if m.Prompt == "ref" {
			return "@ref" + strconv.Itoa(i+1)
		}
		n := 0
		for _, ref := range refs[:i+1] {
			if ref.kind == refs[i].kind {
				n++
			}
		}
		return kindLabels[refs[i].kind] + " " + strconv.Itoa(n)
	}
	mentioned := make([]bool, len(refs))
	var text strings.Builder
	last := 0
	for _, at := range mention.FindAllStringSubmatchIndex(prompt, -1) {
		n, _ := strconv.Atoi(prompt[at[2]:at[3]])
		if n < 1 || n > len(refs) {
			return "", invalid("提示词引用的素材编号无效")
		}
		mentioned[n-1] = true
		text.WriteString(prompt[last:at[0]])
		text.WriteString(name(n - 1))
		// PixVerse reads a mention up to the next space.
		if m.Prompt == "ref" && !frames && at[1] < len(prompt) && !unicode.IsSpace(rune(prompt[at[1]])) {
			text.WriteByte(' ')
		}
		last = at[1]
	}
	text.WriteString(prompt[last:])
	if m.Prompt == "ref" && !frames {
		// The model only uses the references its prompt names.
		var rest []string
		for i, said := range mentioned {
			if !said {
				rest = append(rest, name(i))
			}
		}
		out := strings.TrimRight(text.String(), " ")
		if len(rest) > 0 {
			out += " " + strings.Join(rest, " ")
		}
		return out, nil
	}
	if len(refs) == 0 {
		return text.String(), nil
	}
	lines := make([]string, len(refs))
	for i, note := range p.Notes {
		lines[i] = fmt.Sprintf("%s = %s", note.Name, name(i))
		if note.Purpose != "" {
			lines[i] += " (" + note.Purpose + ")"
		}
	}
	return text.String() + "\n\nAttached reference mapping (in attachment order):\n" + strings.Join(lines, "\n"), nil
}
