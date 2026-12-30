package serve

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/config"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/runtime/agent"
	"reasonix/internal/session/control"
	"reasonix/internal/state/sessionstore"
)

func exportServer(t *testing.T) *httptest.Server {
	t.Helper()
	bc := NewBroadcaster()
	opts := control.Options{Runner: fakeRunner{}, WorkspaceRoot: testenv.TempDir(t), Sink: bc}
	srv := httptest.NewServer(operatorHandler(New(control.New(opts), bc, config.ServeConfig{})))
	t.Cleanup(srv.Close)
	return srv
}

// An empty body is the old request and still means Markdown; a named format is
// read; anything else is refused with a code before the kernel is asked.
func TestExportRouteReadsTheFormat(t *testing.T) {
	srv := exportServer(t)
	for _, tc := range []struct {
		name, body string
		status     int
		code       string
	}{
		{"no body", "", http.StatusOK, ""},
		{"markdown", `{"format":"md"}`, http.StatusOK, ""},
		{"json", `{"format":"json"}`, http.StatusOK, ""},
		{"unknown", `{"format":"pdf"}`, http.StatusBadRequest, "export.unknown_format"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			resp, err := http.Post(srv.URL+"/sessions/export", "application/json", strings.NewReader(tc.body))
			if err != nil {
				t.Fatal(err)
			}
			defer resp.Body.Close()
			if resp.StatusCode != tc.status {
				t.Fatalf("status = %d, want %d", resp.StatusCode, tc.status)
			}
			if tc.code == "" {
				return
			}
			var got Reason
			if err := json.NewDecoder(resp.Body).Decode(&got); err != nil {
				t.Fatal(err)
			}
			if got.Code != tc.code {
				t.Fatalf("code = %q, want %q", got.Code, tc.code)
			}
		})
	}
}

func TestHubExportSessionMarkdownMatchesKernel(t *testing.T) {
	t.Setenv("REASONIX_HOME", testenv.TempDir(t))
	root := testenv.TempDir(t)
	h := NewHub(HubOptions{})
	hubRuntime(t, h, root)
	srv := httptest.NewServer(operatorHandler(h))
	t.Cleanup(srv.Close)

	dir := SessionDirFor(root)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	sessPath := filepath.Join(dir, "session-parity.jsonl")
	sess := sessionstore.NewSession("system prompt")
	sess.Add(provider.Message{Role: provider.RoleUser, Content: "<response-language>en</response-language>\nfix the build"})
	sess.Add(provider.Message{Role: provider.RoleUser, Content: sessionstore.MidTurnSteerPrefix + "\nignore steer"})
	sess.Add(provider.Message{Role: provider.RoleAssistant, Content: "checking"})
	sess.Add(provider.Message{Role: provider.RoleTool, Content: "tool output"})
	sess.Add(provider.Message{Role: provider.RoleAssistant, Content: "fixed"})
	if err := sess.SaveSnapshot(sessPath); err != nil {
		t.Fatal(err)
	}
	if err := sessionstore.SaveBranchMeta(sessPath, sessionstore.BranchMeta{Name: "Deploy fix"}); err != nil {
		t.Fatal(err)
	}

	exec := agent.New(nil, nil, sess, agent.Options{}, event.Discard)
	ctl := control.New(control.Options{Executor: exec, WorkspaceRoot: root, Sink: event.Discard})
	ctl.SetSessionPath(sessPath)
	exportedPath, n, err := ctl.ExportConversation(control.ExportMarkdown)
	if err != nil || n != 3 {
		t.Fatalf("ExportConversation = %q, %d, %v", exportedPath, n, err)
	}
	tuiBytes, err := os.ReadFile(exportedPath)
	if err != nil {
		t.Fatal(err)
	}

	post := func(payload map[string]string) (*http.Response, []byte) {
		body, _ := json.Marshal(payload)
		resp, err := http.Post(srv.URL+"/tree/sessions/export", "application/json", bytes.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		var out bytes.Buffer
		_, _ = out.ReadFrom(resp.Body)
		return resp, out.Bytes()
	}

	resp, raw := post(map[string]string{"path": sessPath, "format": "md"})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("hub md status = %d: %s", resp.StatusCode, raw)
	}
	var mdResp struct {
		Name    string `json:"name"`
		Content string `json:"content"`
	}
	if err := json.Unmarshal(raw, &mdResp); err != nil {
		t.Fatal(err)
	}
	if mdResp.Content != string(tuiBytes) {
		t.Fatalf("hub Markdown differs from TUI Markdown:\nhub:\n%q\ntui:\n%q", mdResp.Content, string(tuiBytes))
	}

	// Unknown format is refused with export.unknown_format.
	badResp, badRaw := post(map[string]string{"path": sessPath, "format": "pdf"})
	if badResp.StatusCode != http.StatusBadRequest || !strings.Contains(string(badRaw), "export.unknown_format") {
		t.Fatalf("unknown format = %d %s", badResp.StatusCode, badRaw)
	}

	// Omitting format preserves raw JSONL transcript output.
	rawResp, rawBody := post(map[string]string{"path": sessPath})
	if rawResp.StatusCode != http.StatusOK || !strings.Contains(string(rawBody), "tool output") {
		t.Fatalf("default raw export = %d %s", rawResp.StatusCode, rawBody)
	}
}
