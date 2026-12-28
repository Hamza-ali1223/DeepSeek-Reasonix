package tui

import (
	"encoding/json"
	"strings"
	"testing"

	"reasonix/internal/contract/eventwire"
	"reasonix/internal/contract/htmlspec"
)

func TestRenderHTMLTUIOneLineSummary(t *testing.T) {
	spec := `{"title":"Loan Calculator","html":"<div>calc</div>"}`
	saved := "/tmp/reasonix/html-previews/html-1234567890ab.html"

	directItem := &Item{
		Kind: ItemTool,
		Tool: &eventwire.Tool{
			ID:     "c1",
			Name:   htmlspec.ToolName,
			Args:   spec,
			Output: "html_id: html-1234567890ab\nDisplayed: Loan Calculator\nSaved: " + saved,
		},
	}
	hSpec, path, ok := htmlCanvasOf(directItem)
	if !ok || hSpec.Title != "Loan Calculator" || path != saved {
		t.Fatalf("direct htmlCanvasOf failed: ok=%v spec=%+v path=%q", ok, hSpec, path)
	}
	rows := htmlCanvasRows(hSpec, path, 120)
	if len(rows) != 1 || !strings.Contains(rows[0], "Loan Calculator") || !strings.Contains(rows[0], saved) {
		t.Fatalf("expected 1-line summary with title and saved path, got %q", rows)
	}

	wrappedArgs, _ := json.Marshal(map[string]any{
		"action":        "call",
		"capability_id": "tool:render_html",
		"arguments":     json.RawMessage(spec),
	})
	capItem := &Item{
		Kind: ItemTool,
		Tool: &eventwire.Tool{
			ID:           "c2",
			Name:         "use_capability",
			ResolvedName: htmlspec.ToolName,
			Args:         string(wrappedArgs),
			Output:       `{"html_id":"html-1234567890ab","saved_path":"` + saved + `","nonblocking":true}`,
		},
	}
	hSpec2, path2, ok2 := htmlCanvasOf(capItem)
	if !ok2 || hSpec2.Title != "Loan Calculator" || path2 != saved {
		t.Fatalf("use_capability htmlCanvasOf failed: ok=%v spec=%+v path=%q", ok2, hSpec2, path2)
	}
}
