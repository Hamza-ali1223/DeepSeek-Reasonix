package htmlspec

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"strings"
	"unicode/utf8"
)

const (
	ToolName            = "render_html"
	ActionID            = "html_input"
	MaxHTMLBytes        = 262144
	MaxInputBytes       = 16384
	MaxTitleBytes       = 200
	MinHeight           = 80
	MaxHeight           = 1600
	ThemeModeAuto       = "auto"
	ThemeModeStandalone = "standalone"
)

type Spec struct {
	Title       string `json:"title"`
	HTML        string `json:"html"`
	Height      int    `json:"height,omitempty"`
	ReturnInput bool   `json:"return_input,omitempty"`
	ThemeMode   string `json:"theme_mode,omitempty"`
	AllowCDN    bool   `json:"allow_cdn,omitempty"`
}

func Parse(raw []byte) (*Spec, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return nil, ErrSchemaInvalid
	}
	// Allow generous envelope overhead around the 256 KiB html body (JSON escaping can expand bytes).
	if len(trimmed) > MaxHTMLBytes*2+8192 {
		return nil, ErrTooLarge
	}
	dec := json.NewDecoder(bytes.NewReader(trimmed))
	dec.DisallowUnknownFields()
	var s Spec
	if err := dec.Decode(&s); err != nil {
		return nil, ErrSchemaInvalid
	}
	if _, err := dec.Token(); err != io.EOF {
		return nil, ErrSchemaInvalid
	}
	if err := s.NormalizeAndValidate(); err != nil {
		return nil, err
	}
	return &s, nil
}

func (s *Spec) NormalizeAndValidate() error {
	if s == nil {
		return ErrSchemaInvalid
	}
	s.Title = strings.TrimSpace(s.Title)
	if s.Title == "" || len(s.Title) > MaxTitleBytes || !utf8.ValidString(s.Title) {
		return ErrSchemaInvalid
	}
	if !utf8.ValidString(s.HTML) {
		return ErrSchemaInvalid
	}
	if strings.TrimSpace(s.HTML) == "" {
		return ErrEmptyHTML
	}
	if len(s.HTML) > MaxHTMLBytes {
		return ErrTooLarge
	}
	mode := strings.TrimSpace(s.ThemeMode)
	switch mode {
	case "", ThemeModeAuto:
		s.ThemeMode = ThemeModeAuto
	case ThemeModeStandalone:
		s.ThemeMode = ThemeModeStandalone
	default:
		return ErrInvalidThemeMode
	}
	if s.Height != 0 {
		s.Height = ClampHeight(s.Height)
	}
	return nil
}

func ClampHeight(h int) int {
	if h < MinHeight {
		return MinHeight
	}
	if h > MaxHeight {
		return MaxHeight
	}
	return h
}

func (s *Spec) Redact(fn func(string) string) {
	if s == nil || fn == nil {
		return
	}
	s.Title = fn(s.Title)
	s.HTML = fn(s.HTML)
}

func (s *Spec) Canonical() ([]byte, error) {
	if s == nil {
		return nil, ErrSchemaInvalid
	}
	return json.Marshal(s)
}

func (s *Spec) ID() string {
	b, err := s.Canonical()
	if err != nil {
		return ""
	}
	sum := sha256.Sum256(b)
	return "html-" + hex.EncodeToString(sum[:6])
}

func FromCall(name, resolved, args string) (*Spec, error) {
	if resolved != "" && resolved != ToolName {
		return nil, ErrExpired
	}
	raw := []byte(args)
	if name != ToolName {
		if name != "use_capability" {
			return nil, ErrExpired
		}
		var proxy struct {
			Action    string          `json:"action"`
			ID        string          `json:"capability_id"`
			Arguments json.RawMessage `json:"arguments"`
		}
		if json.Unmarshal(raw, &proxy) != nil || !strings.EqualFold(strings.TrimSpace(proxy.Action), "call") || strings.TrimSpace(proxy.ID) != "tool:"+ToolName {
			return nil, ErrExpired
		}
		raw = proxy.Arguments
	}
	return Parse(raw)
}

// ValidateAndRedactInput enforces the 16 KiB serialized cap on incoming
// sendInput payloads and redacts credentials across all nested string values.
func ValidateAndRedactInput(raw json.RawMessage, redact func(string) string) (json.RawMessage, error) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return json.RawMessage(`{}`), nil
	}
	if len(trimmed) > MaxInputBytes {
		return nil, ErrInputTooLarge
	}
	var parsed any
	if err := json.Unmarshal(trimmed, &parsed); err != nil {
		return nil, ErrSchemaInvalid
	}
	if redact != nil {
		parsed = redactValue(parsed, redact)
	}
	out, err := json.Marshal(parsed)
	if err != nil {
		return nil, ErrSchemaInvalid
	}
	if len(out) > MaxInputBytes {
		return nil, ErrInputTooLarge
	}
	return out, nil
}

func redactValue(v any, redact func(string) string) any {
	switch x := v.(type) {
	case string:
		return redact(x)
	case []any:
		out := make([]any, len(x))
		for i, item := range x {
			out[i] = redactValue(item, redact)
		}
		return out
	case map[string]any:
		out := make(map[string]any, len(x))
		for k, val := range x {
			out[redact(k)] = redactValue(val, redact)
		}
		return out
	default:
		return v
	}
}
