package control

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/runtime/agent"
	"reasonix/internal/state/sessionstore"
)

func exportController(t *testing.T, workspace string, msgs ...provider.Message) *Controller {
	t.Helper()
	sess := sessionstore.NewSession("system text never exported")
	for _, m := range msgs {
		sess.Add(m)
	}
	exec := agent.New(nil, nil, sess, agent.Options{}, event.Discard)
	return New(Options{Executor: exec, WorkspaceRoot: workspace, Sink: event.Discard})
}

func TestExportKeepsOnlyWhatWasSaid(t *testing.T) {
	msgs := []provider.Message{
		{Role: provider.RoleUser, Content: "fix the bug"},
		{Role: provider.RoleAssistant, Content: "looking", ReasoningContent: "private thoughts"},
		{Role: provider.RoleTool, Content: "tool output"},
		{Role: provider.RoleUser, Content: "host note", HostAuthored: true},
		{Role: provider.RoleAssistant, Content: "done"},
	}
	got, n := ConversationMarkdown("", msgs)
	want := "# reasonix session\n\n## User\n\nfix the bug\n\n## Assistant\n\nlooking\n\ndone\n\n"
	if got != want || n != 3 {
		t.Fatalf("export = %q (%d), want %q", got, n, want)
	}

	titled, tn := ConversationMarkdown("Deploy\nfix  notes", []provider.Message{
		{Role: provider.RoleUser, Content: "<response-language>en</response-language>\ncheck build"},
		{Role: provider.RoleUser, Content: sessionstore.MidTurnSteerPrefix + "\nchange plan"},
		{Role: provider.RoleAssistant, Content: "checked"},
	})
	wantTitled := "# Deploy fix notes\n\n## User\n\ncheck build\n\n## Assistant\n\nchecked\n\n"
	if titled != wantTitled || tn != 2 {
		t.Fatalf("titled export = %q (%d), want %q", titled, tn, wantTitled)
	}
}

// Two exports in the same second must both survive, and a name an attacker
// planted as a symlink must be skipped, not written through.
func TestExportCreatesExclusivelyAndNeverFollowsASymlink(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("symlink creation needs privileges on Windows")
	}
	ws := testenv.TempDir(t)
	outside := filepath.Join(testenv.TempDir(t), "victim")
	c := exportController(t, ws, provider.Message{Role: provider.RoleUser, Content: "hello"})

	first, n, err := c.ExportConversation(ExportMarkdown)
	if err != nil || n != 1 {
		t.Fatalf("first export = %q, %d, %v", first, n, err)
	}
	if err := os.Remove(first); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, first); err != nil {
		t.Fatal(err)
	}
	second, _, err := c.ExportConversation(ExportMarkdown)
	if err != nil || second == first {
		t.Fatalf("export over a planted symlink = %q, %v", second, err)
	}
	if _, err := os.Stat(outside); !os.IsNotExist(err) {
		t.Fatalf("the symlink target was written: %v", err)
	}
	third, _, err := c.ExportConversation(ExportMarkdown)
	if err != nil || third == second || third == first {
		t.Fatalf("same-second export collided: %q %q %q, %v", first, second, third, err)
	}
	if raw, _ := os.ReadFile(second); !strings.Contains(string(raw), "hello") {
		t.Fatalf("exported file = %q", raw)
	}
	if info, _ := os.Stat(second); runtime.GOOS != "windows" && info.Mode().Perm() != 0o600 {
		t.Fatalf("mode = %v", info.Mode().Perm())
	}
}

func TestExportOfAnEmptyConversationWritesNothing(t *testing.T) {
	ws := testenv.TempDir(t)
	c := exportController(t, ws)
	if path, n, err := c.ExportConversation(ExportMarkdown); path != "" || n != 0 || err != nil {
		t.Fatalf("empty export = %q, %d, %v", path, n, err)
	}
	if entries, _ := os.ReadDir(ws); len(entries) != 0 {
		t.Fatalf("workspace has %d files", len(entries))
	}
}

// JSON is the record Studio's menu saves: every stored message under a title.
func TestExportJSONWritesStudiosRecordShape(t *testing.T) {
	ws := testenv.TempDir(t)
	c := exportController(t, ws,
		provider.Message{Role: provider.RoleUser, Content: "fix the bug"},
		provider.Message{Role: provider.RoleTool, Content: "tool output"},
		provider.Message{Role: provider.RoleAssistant, Content: "done"},
	)
	path, n, err := c.ExportConversation(ExportJSON)
	if err != nil || n != 2 || !strings.HasSuffix(path, ".json") {
		t.Fatalf("json export = %q, %d, %v", path, n, err)
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var got struct {
		Version    int                `json:"version"`
		Title      string             `json:"title"`
		ExportedAt string             `json:"exportedAt"`
		Records    []provider.Message `json:"records"`
	}
	if err := json.Unmarshal(raw, &got); err != nil {
		t.Fatalf("not JSON: %v\n%s", err, raw)
	}
	if got.Version != 1 || got.Title == "" || got.ExportedAt == "" {
		t.Fatalf("header = %+v", got)
	}
	var tool bool
	for _, r := range got.Records {
		tool = tool || (r.Role == provider.RoleTool && r.Content == "tool output")
	}
	if !tool {
		t.Fatalf("JSON keeps every stored message, tool traffic included: %+v", got.Records)
	}
}

func TestExportRefusesAnUnknownFormatWithItsSentinel(t *testing.T) {
	ws := testenv.TempDir(t)
	c := exportController(t, ws, provider.Message{Role: provider.RoleUser, Content: "hello"})
	if _, _, err := c.ExportConversation("pdf"); !errors.Is(err, ErrUnknownExportFormat) {
		t.Fatalf("err = %v, want ErrUnknownExportFormat", err)
	}
	if _, err := ParseExportFormat("pdf"); !errors.Is(err, ErrUnknownExportFormat) {
		t.Fatalf("parse err = %v", err)
	}
	for in, want := range map[string]ExportFormat{"": ExportMarkdown, "md": ExportMarkdown, " JSON ": ExportJSON} {
		if got, err := ParseExportFormat(in); err != nil || got != want {
			t.Errorf("ParseExportFormat(%q) = %q, %v", in, got, err)
		}
	}
	if entries, _ := os.ReadDir(ws); len(entries) != 0 {
		t.Fatalf("a refused export wrote %d files", len(entries))
	}
}
