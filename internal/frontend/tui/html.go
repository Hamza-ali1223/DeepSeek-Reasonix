package tui

import (
	"encoding/json"
	"strings"

	"reasonix/internal/contract/htmlspec"
	"reasonix/internal/frontend/termrender"
)

func htmlCanvasOf(it *Item) (*htmlspec.Spec, string, bool) {
	t := it.Tool
	if t == nil || it.Running || t.Err != "" || t.Output == "" {
		return nil, "", false
	}
	spec, err := htmlspec.FromCall(t.Name, t.ResolvedName, t.Args)
	if err != nil {
		return nil, "", false
	}
	return spec, htmlSavedPath(t.Output), true
}

func htmlSavedPath(out string) string {
	var parsed struct {
		SavedPath string `json:"saved_path"`
	}
	if json.Unmarshal([]byte(out), &parsed) == nil && strings.TrimSpace(parsed.SavedPath) != "" {
		return strings.TrimSpace(parsed.SavedPath)
	}
	for line := range strings.SplitSeq(out, "\n") {
		if after, ok := strings.CutPrefix(line, "Saved: "); ok {
			return strings.TrimSpace(after)
		}
	}
	return ""
}

func htmlCanvasRows(spec *htmlspec.Spec, savedPath string, width int) []string {
	avail := max(width-len([]rune(connector)), 1)
	summary := spec.Title
	if savedPath != "" {
		summary += " · " + savedPath + " (open in browser)"
	}
	return []string{termrender.Dim(connector + oneLine(summary, avail))}
}
