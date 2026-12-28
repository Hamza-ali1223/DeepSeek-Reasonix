package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"reasonix/internal/base/secrets"
	"reasonix/internal/contract/htmlspec"
	"reasonix/internal/contract/tool"
)

type RenderHTMLOptions struct {
	NativeCanvas bool
	PreviewDir   func() string
}

type RenderHTMLTool struct {
	opts RenderHTMLOptions
}

func NewRenderHTMLTool(opts RenderHTMLOptions) *RenderHTMLTool {
	return &RenderHTMLTool{opts: opts}
}

func (t *RenderHTMLTool) NativeCanvas() bool { return t != nil && t.opts.NativeCanvas }
func (*RenderHTMLTool) Name() string         { return htmlspec.ToolName }
func (*RenderHTMLTool) Description() string {
	return "Render a live sandboxed HTML/CSS/JS canvas for bespoke interactive visualizations, calculators, simulations, or custom UI. Self-contained HTML up to 256 KiB; offline by default (set allow_cdn=true only when CDN libraries are required). Theme tokens (--rx-bg, --rx-surface, --rx-ink, --rx-muted, --rx-border, --rx-accent, --rx-brand, --rx-font-sans, --rx-font-mono) and data-theme sync live with Studio; use theme_mode='auto' (default) for Studio-styled defaults or 'standalone' for custom page styling. Set return_input=true only when the user should send structured data back via window.reasonix.sendInput(data, label)."
}
func (*RenderHTMLTool) ReadOnly() bool { return true }
func (t *RenderHTMLTool) Reach() tool.Reach {
	if t != nil && t.opts.NativeCanvas {
		return tool.ReachHostControl
	}
	return tool.ReachUnstated
}
func (*RenderHTMLTool) DecisionBarrier() bool { return true }
func (*RenderHTMLTool) SnipHint() tool.SnipHint {
	return tool.SnipHint{Head: 4, Tail: 2, HeadChars: 1000, TailChars: 500}
}

var renderHTMLSchema = json.RawMessage(`{"type":"object","additionalProperties":false,"required":["title","html"],"properties":{` +
	`"title":{"type":"string","minLength":1,"maxLength":200,"description":"Short canvas title."},` +
	`"html":{"type":"string","minLength":1,"description":"Self-contained UTF-8 HTML document or fragment (max 256 KiB)."},` +
	`"height":{"type":"integer","minimum":80,"maximum":1600,"description":"Optional initial height hint in pixels (80..1600)."},` +
	`"return_input":{"type":"boolean","description":"When true, expose window.reasonix.sendInput(data, label) to return user input asynchronously."},` +
	`"theme_mode":{"type":"string","enum":["auto","standalone"],"description":"'auto' (default) applies low-specificity Studio base theme; 'standalone' omits base page defaults."},` +
	`"allow_cdn":{"type":"boolean","description":"When true, request user consent to load scripts/styles/fonts from the curated CDN allowlist."}}}`)

func (*RenderHTMLTool) Schema() json.RawMessage { return renderHTMLSchema }

func (t *RenderHTMLTool) Execute(ctx context.Context, args json.RawMessage) (string, error) {
	spec, err := htmlspec.Parse(args)
	if err != nil {
		return "", err
	}
	spec.Redact(secrets.RedactCredentials)
	if err := spec.NormalizeAndValidate(); err != nil {
		return "", err
	}
	id := spec.ID()

	var savedPath string
	if !t.opts.NativeCanvas {
		path, writeErr := t.writePreviewFile(id, spec)
		if writeErr != nil {
			return "", writeErr
		}
		savedPath = path
	}

	if spec.ReturnInput {
		callID, _, asker, available := CallContext(ctx)
		if available && asker != nil {
			if publisher, ok := asker.(NativeSurfacePublisher); ok {
				if err := publisher.PublishNativeSurface(callID, id); err != nil {
					return "", err
				}
				payload := map[string]any{
					"html_id":     id,
					"title":       spec.Title,
					"nonblocking": true,
				}
				if savedPath != "" {
					payload["saved_path"] = savedPath
				}
				raw, marshalErr := json.Marshal(payload)
				return string(raw), marshalErr
			}
		}
		notice := "html_id: " + id + "\nDisplayed: " + spec.Title
		if savedPath != "" {
			notice += "\nSaved: " + savedPath
		}
		notice += "\nNote: return_input was requested, but this host has no interactive Studio canvas publisher. Do not invent user input."
		return notice, nil
	}

	out := "html_id: " + id + "\nDisplayed: " + spec.Title
	if savedPath != "" {
		out += "\nSaved: " + savedPath
	}
	return out, nil
}

func (t *RenderHTMLTool) writePreviewFile(id string, spec *htmlspec.Spec) (string, error) {
	base := ""
	if t.opts.PreviewDir != nil {
		base = strings.TrimSpace(t.opts.PreviewDir())
	}
	if base == "" {
		base = filepath.Join(os.TempDir(), "reasonix-html-previews")
	}
	dir := filepath.Join(base, "html-previews")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", fmt.Errorf("create html preview dir: %w", err)
	}
	target := filepath.Join(dir, id+".html")
	doc := standalonePreviewDocument(spec)
	if err := os.WriteFile(target, []byte(doc), 0o600); err != nil {
		return "", fmt.Errorf("write html preview: %w", err)
	}
	return target, nil
}

func standalonePreviewDocument(spec *htmlspec.Spec) string {
	lower := strings.ToLower(spec.HTML)
	if strings.Contains(lower, "<!doctype") || strings.Contains(lower, "<html") {
		return spec.HTML
	}
	return "<!doctype html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<title>" +
		escapeHTMLText(spec.Title) +
		"</title>\n</head>\n<body>\n" +
		spec.HTML +
		"\n</body>\n</html>\n"
}

func escapeHTMLText(s string) string {
	r := strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;")
	return r.Replace(s)
}
