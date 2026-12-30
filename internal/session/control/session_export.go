package control

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"reasonix/internal/contract/provider"
	"reasonix/internal/state/sessionstore"
)

// ErrNoWorkspace is returned when a session has no workspace to export into.
var ErrNoWorkspace = errors.New("session has no workspace root")

// ErrUnknownExportFormat is returned for a format other than md or json.
var ErrUnknownExportFormat = errors.New("unknown export format")

// ExportFormat is the file an export writes: Markdown prose or the JSON record.
type ExportFormat string

const (
	ExportMarkdown ExportFormat = "md"
	ExportJSON     ExportFormat = "json"
)

// ParseExportFormat reads a requested format; empty means Markdown.
func ParseExportFormat(s string) (ExportFormat, error) {
	switch f := ExportFormat(strings.ToLower(strings.TrimSpace(s))); f {
	case "", ExportMarkdown:
		return ExportMarkdown, nil
	case ExportJSON:
		return ExportJSON, nil
	default:
		return "", fmt.Errorf("%w: %q", ErrUnknownExportFormat, s)
	}
}

const maxExportNames = 100

// ExportConversation writes the conversation in format into the workspace
// root and returns the file's path and how many said messages it holds. Zero
// messages writes nothing. The file is created exclusively and never through a
// symlink, so a planted name can neither be overwritten nor lead outside.
func (c *Controller) ExportConversation(format ExportFormat) (path string, messages int, err error) {
	if format != ExportMarkdown && format != ExportJSON {
		return "", 0, fmt.Errorf("%w: %q", ErrUnknownExportFormat, format)
	}
	history := c.History()
	doc, n := ConversationMarkdown(SessionExportTitle(c.SessionPath()), history)
	if n == 0 {
		return "", 0, nil
	}
	if c.workspaceRoot == "" {
		return "", 0, ErrNoWorkspace
	}
	if format == ExportJSON {
		raw, err := c.conversationJSON(history)
		if err != nil {
			return "", 0, err
		}
		doc = string(raw)
	}
	path, err = c.writeExport(string(format), doc)
	if err != nil {
		return "", 0, err
	}
	return path, n, nil
}

// conversationJSON is the record Studio's session menu saves as JSON: every
// stored message under a title, or the native archive for a session bound to
// an agent composition, which Studio saves unchanged.
func (c *Controller) conversationJSON(history []provider.Message) ([]byte, error) {
	sessionPath := c.SessionPath()
	if c.executor != nil && c.executor.Session().Composition() != nil {
		if sessionPath == "" {
			return nil, errors.New("a composed session exports from its saved transcript, and this one has none")
		}
		return sessionstore.ExportNativeArchive(sessionPath)
	}
	title := strings.TrimSuffix(filepath.Base(sessionPath), ".jsonl")
	if sessionPath == "" {
		title = "reasonix-session"
	}
	if history == nil {
		history = []provider.Message{}
	}
	return json.MarshalIndent(struct {
		Version    int                `json:"version"`
		Title      string             `json:"title"`
		ExportedAt string             `json:"exportedAt"`
		Records    []provider.Message `json:"records"`
	}{1, title, time.Now().UTC().Format(time.RFC3339Nano), history}, "", "  ")
}

func (c *Controller) writeExport(ext, doc string) (string, error) {
	root, err := os.OpenRoot(c.workspaceRoot)
	if err != nil {
		return "", err
	}
	defer root.Close()
	stem := "session-" + time.Now().Format("20060102-150405")
	for i := range maxExportNames {
		name := stem + "." + ext
		if i > 0 {
			name = fmt.Sprintf("%s-%d.%s", stem, i+1, ext)
		}
		f, err := root.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
		if errors.Is(err, os.ErrExist) {
			continue
		}
		if err != nil {
			return "", err
		}
		_, werr := f.WriteString(doc)
		if cerr := f.Close(); werr == nil {
			werr = cerr
		}
		if werr != nil {
			return "", werr
		}
		return c.workspaceRoot + string(os.PathSeparator) + name, nil
	}
	return "", os.ErrExist
}

// SessionExportTitle returns the session's persisted display name when set,
// collapsing line breaks so it fits a single Markdown heading line.
func SessionExportTitle(sessionPath string) string {
	if strings.TrimSpace(sessionPath) == "" {
		return ""
	}
	meta, ok, err := sessionstore.LoadBranchMeta(sessionPath)
	if err != nil || !ok {
		return ""
	}
	return sanitizeExportTitle(meta.Name)
}

func sanitizeExportTitle(s string) string {
	return strings.Join(strings.Fields(s), " ")
}

// ConversationMarkdown renders what the person and the model said: no system
// text, reasoning, tool traffic, steers or lines the host wrote on the
// person's behalf. Empty titles fall back to "reasonix session".
func ConversationMarkdown(title string, msgs []provider.Message) (doc string, n int) {
	heading := sanitizeExportTitle(title)
	if heading == "" {
		heading = "reasonix session"
	}
	var b strings.Builder
	b.WriteString("# " + heading + "\n\n")
	var last provider.Role
	for _, msg := range msgs {
		var content string
		switch msg.Role {
		case provider.RoleUser:
			if _, _, steer := sessionstore.SteerKind(msg.Content); steer || msg.HostAuthored {
				continue
			}
			content = sessionstore.UserMessageText(msg)
		case provider.RoleAssistant:
			content = msg.Content
		default:
			continue
		}
		if content = strings.TrimSpace(content); content == "" {
			continue
		}
		if msg.Role != last {
			b.WriteString("## " + map[provider.Role]string{provider.RoleUser: "User", provider.RoleAssistant: "Assistant"}[msg.Role] + "\n\n")
		}
		b.WriteString(content + "\n\n")
		last = msg.Role
		n++
	}
	return b.String(), n
}
