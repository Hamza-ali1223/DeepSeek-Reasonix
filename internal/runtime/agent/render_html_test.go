package agent

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/htmlspec"
	"reasonix/internal/contract/tool"
)

type stubHTMLPublisher struct {
	published []struct{ callID, surfaceID string }
}

func (s *stubHTMLPublisher) Ask(context.Context, []event.AskQuestion) ([]event.AskAnswer, error) {
	return nil, errors.New("render_html must never call blocking Ask")
}

func (s *stubHTMLPublisher) PublishNativeSurface(callID, surfaceID string) error {
	s.published = append(s.published, struct{ callID, surfaceID string }{callID, surfaceID})
	return nil
}

func TestRenderHTMLToolMetadata(t *testing.T) {
	tl := NewRenderHTMLTool(RenderHTMLOptions{NativeCanvas: true})
	if !tl.ReadOnly() {
		t.Fatal("render_html must be ReadOnly")
	}
	if tl.Reach() != tool.ReachHostControl {
		t.Fatalf("expected ReachHostControl, got %v", tl.Reach())
	}
	if !tl.DecisionBarrier() {
		t.Fatal("render_html must be a DecisionBarrier")
	}
}

func TestRenderHTMLStudioZeroDiskWritesAndInputGating(t *testing.T) {
	previewRoot := testenv.TempDir(t)
	tl := NewRenderHTMLTool(RenderHTMLOptions{
		NativeCanvas: true,
		PreviewDir:   func() string { return previewRoot },
	})
	pub := &stubHTMLPublisher{}
	ctx := WithCallContext(context.Background(), "call-1", event.Discard, pub, true)

	out, err := tl.Execute(ctx, json.RawMessage(`{"title":"Static","html":"<p>hello</p>"}`))
	if err != nil {
		t.Fatal(err)
	}
	if len(pub.published) != 0 {
		t.Fatalf("return_input=false must not publish, got %+v", pub.published)
	}
	if strings.Contains(out, "Saved:") {
		t.Fatalf("Studio render must not save to disk, got: %s", out)
	}
	entries, err := os.ReadDir(previewRoot)
	if err != nil || len(entries) != 0 {
		t.Fatalf("expected zero files in previewRoot during Studio render, got %v (err=%v)", entries, err)
	}

	out2, err := tl.Execute(ctx, json.RawMessage(`{"title":"Interactive","html":"<button>Go</button>","return_input":true}`))
	if err != nil {
		t.Fatal(err)
	}
	if len(pub.published) != 1 || pub.published[0].callID != "call-1" || !strings.HasPrefix(pub.published[0].surfaceID, "html-") {
		t.Fatalf("expected PublishNativeSurface for call-1, got %+v", pub.published)
	}
	var parsed map[string]any
	if err := json.Unmarshal([]byte(out2), &parsed); err != nil || parsed["nonblocking"] != true {
		t.Fatalf("expected nonblocking JSON output, got %s", out2)
	}
}

func TestRenderHTMLNonStudioWritesOutsideWorkspaceAndRedacts(t *testing.T) {
	workspaceDir := testenv.TempDir(t)
	cacheDir := testenv.TempDir(t)
	tl := NewRenderHTMLTool(RenderHTMLOptions{
		NativeCanvas: false,
		PreviewDir:   func() string { return cacheDir },
	})

	secret := "sk-1234567890abcdef1234567890abcdef"
	args := `{"title":"Secret ` + secret + `","html":"<p>Bearer ` + secret + `</p>","return_input":true}`
	out, err := tl.Execute(context.Background(), json.RawMessage(args))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(out, secret) {
		t.Fatalf("secret leaked in tool output: %s", out)
	}
	if !strings.Contains(out, "Saved: ") || !strings.Contains(out, "no interactive Studio canvas publisher") {
		t.Fatalf("expected Saved path and non-fatal notice, got: %s", out)
	}
	var savedPath string
	for line := range strings.SplitSeq(out, "\n") {
		if after, ok := strings.CutPrefix(line, "Saved: "); ok {
			savedPath = strings.TrimSpace(after)
		}
	}
	if savedPath == "" || !strings.HasPrefix(savedPath, cacheDir) {
		t.Fatalf("expected saved file under cacheDir %q, got %q", cacheDir, savedPath)
	}
	if strings.HasPrefix(savedPath, workspaceDir) {
		t.Fatalf("preview file must never be written inside workspaceDir")
	}
	content, err := os.ReadFile(savedPath)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(content), secret) {
		t.Fatalf("secret leaked in saved preview html: %s", string(content))
	}
	if filepath.Ext(savedPath) != ".html" {
		t.Fatalf("expected .html extension, got %q", savedPath)
	}
}

func TestRenderHTMLRejectsOversized(t *testing.T) {
	tl := NewRenderHTMLTool(RenderHTMLOptions{NativeCanvas: true})
	big := strings.Repeat("x", htmlspec.MaxHTMLBytes+1)
	if _, err := tl.Execute(context.Background(), json.RawMessage(`{"title":"Big","html":"`+big+`"}`)); !errors.Is(err, htmlspec.ErrTooLarge) {
		t.Fatalf("expected ErrTooLarge, got %v", err)
	}
}
