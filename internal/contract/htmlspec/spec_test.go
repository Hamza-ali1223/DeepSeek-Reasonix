package htmlspec

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func TestParseBoundsAndValidation(t *testing.T) {
	exact := strings.Repeat("a", MaxHTMLBytes)
	spec, err := Parse([]byte(`{"title":"Exact","html":"` + exact + `"}`))
	if err != nil {
		t.Fatalf("exact 256 KiB should pass, got: %v", err)
	}
	if spec.ThemeMode != ThemeModeAuto {
		t.Fatalf("expected default theme_mode auto, got %q", spec.ThemeMode)
	}

	over := strings.Repeat("a", MaxHTMLBytes+1)
	if _, err := Parse([]byte(`{"title":"Over","html":"` + over + `"}`)); !errors.Is(err, ErrTooLarge) {
		t.Fatalf("expected ErrTooLarge for 256 KiB + 1, got %v", err)
	}

	if _, err := Parse([]byte(`{"title":"Empty","html":"   "}`)); !errors.Is(err, ErrEmptyHTML) {
		t.Fatalf("expected ErrEmptyHTML, got %v", err)
	}

	if _, err := Parse([]byte(`{"title":"","html":"<p>hi</p>"}`)); !errors.Is(err, ErrSchemaInvalid) {
		t.Fatalf("expected ErrSchemaInvalid for empty title, got %v", err)
	}

	if _, err := Parse([]byte(`{"title":"BadMode","html":"<p>hi</p>","theme_mode":"neon"}`)); !errors.Is(err, ErrInvalidThemeMode) {
		t.Fatalf("expected ErrInvalidThemeMode, got %v", err)
	}

	if _, err := Parse([]byte(`{"title":"Unknown","html":"<p>hi</p>","extra":true}`)); !errors.Is(err, ErrSchemaInvalid) {
		t.Fatalf("expected ErrSchemaInvalid for unknown field, got %v", err)
	}
}

func TestHeightClamping(t *testing.T) {
	low, err := Parse([]byte(`{"title":"Low","html":"<p>a</p>","height":10}`))
	if err != nil {
		t.Fatal(err)
	}
	if low.Height != MinHeight {
		t.Fatalf("expected height clamped to %d, got %d", MinHeight, low.Height)
	}

	high, err := Parse([]byte(`{"title":"High","html":"<p>a</p>","height":9999}`))
	if err != nil {
		t.Fatal(err)
	}
	if high.Height != MaxHeight {
		t.Fatalf("expected height clamped to %d, got %d", MaxHeight, high.Height)
	}
}

func TestDeterministicIDAndFromCall(t *testing.T) {
	raw1 := `{"title":"Demo","html":"<div>ok</div>","theme_mode":"auto"}`
	raw2 := `{"html":"<div>ok</div>","title":"Demo"}`
	s1, err := Parse([]byte(raw1))
	if err != nil {
		t.Fatal(err)
	}
	s2, err := Parse([]byte(raw2))
	if err != nil {
		t.Fatal(err)
	}
	if s1.ID() != s2.ID() || !strings.HasPrefix(s1.ID(), "html-") || len(s1.ID()) != len("html-")+12 {
		t.Fatalf("expected identical html-<12-hex> IDs, got %q vs %q", s1.ID(), s2.ID())
	}

	direct, err := FromCall(ToolName, "", raw1)
	if err != nil || direct.ID() != s1.ID() {
		t.Fatalf("direct FromCall failed: %v", err)
	}
	wrapped, _ := json.Marshal(map[string]any{
		"action":        "call",
		"capability_id": "tool:render_html",
		"arguments":     json.RawMessage(raw1),
	})
	viaCap, err := FromCall("use_capability", ToolName, string(wrapped))
	if err != nil || viaCap.ID() != s1.ID() {
		t.Fatalf("use_capability FromCall failed: %v", err)
	}
}

func TestRedactAndInputBounds(t *testing.T) {
	s, err := Parse([]byte(`{"title":"Key sk-secret","html":"<p>token=sk-secret</p>"}`))
	if err != nil {
		t.Fatal(err)
	}
	s.Redact(func(in string) string { return strings.ReplaceAll(in, "sk-secret", "[REDACTED]") })
	if strings.Contains(s.Title, "sk-secret") || strings.Contains(s.HTML, "sk-secret") {
		t.Fatalf("expected redaction on title and html, got %+v", s)
	}

	okPayload := json.RawMessage(`{"nested":{"token":"sk-secret"},"items":["sk-secret"]}`)
	redacted, err := ValidateAndRedactInput(okPayload, func(in string) string {
		return strings.ReplaceAll(in, "sk-secret", "[REDACTED]")
	})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(redacted), "sk-secret") {
		t.Fatalf("expected input redaction, got %s", string(redacted))
	}

	huge := json.RawMessage(`{"v":"` + strings.Repeat("x", MaxInputBytes) + `"}`)
	if _, err := ValidateAndRedactInput(huge, nil); !errors.Is(err, ErrInputTooLarge) {
		t.Fatalf("expected ErrInputTooLarge, got %v", err)
	}
}
