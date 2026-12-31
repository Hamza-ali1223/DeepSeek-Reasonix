package boot

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"reasonix/internal/contract/provider"
	"reasonix/internal/state/sessionstore"
)

const failingChecksHeading = "Checks still failing when last run:"

func writeCheckFixture(t *testing.T, workspace, body string) string {
	t.Helper()
	writeFile(t, workspace, "tools/pytest", "#!/bin/sh\n"+body+"\n")
	exe := filepath.Join(workspace, "tools", "pytest")
	if err := os.Chmod(exe, 0o755); err != nil {
		t.Fatal(err)
	}
	return filepath.ToSlash(exe) + " tests"
}

func requireCheckOutput(t *testing.T, reqs []provider.Request, want string) {
	t.Helper()
	for _, req := range agentRequests(reqs) {
		if slices.ContainsFunc(effectToolResults(req), func(r string) bool { return strings.Contains(r, want) }) {
			return
		}
	}
	t.Fatalf("no tool result carries %q, so the check never ran", want)
}

func TestEffectFailingCheckOutlivesTheFoldUntilItPasses(t *testing.T) {
	isolateConfigHome(t)
	dir := robustTempDir(t)
	t.Chdir(dir)
	check := writeCheckFixture(t, dir, "echo fixture-red\nexit 1")
	runCheck := func(id string) *provider.ToolCall {
		return browserCall(id, "bash", map[string]any{"command": check})
	}
	rec := &progressEffectProvider{bulk: strings.Repeat("work output line with detail. ", 600), script: []*provider.ToolCall{
		browserCall("write-1", "write_file", map[string]any{"path": "notes.md", "content": "findings\n"}),
		runCheck("check-1"),
	}}
	ctrl := buildProgressEffect(t, dir, fmt.Sprintf("boot-failing-check-%d", progressKinds.Add(1)), rec)
	path := filepath.Join(dir, ".reasonix", "sessions", "failing.jsonl")
	ctrl.SetSessionPath(path)
	for i := range 12 {
		if err := ctrl.Run(context.Background(), "keep going"); err != nil {
			t.Fatalf("Run %d: %v", i, err)
		}
	}
	ctrl.Close()

	reqs := rec.requests()
	requireCheckOutput(t, reqs, "fixture-red")
	folded := firstDigestRequest(reqs)
	if folded < 0 {
		t.Fatalf("no request carried a digest (%d requests)", len(reqs))
	}
	want := failingChecksHeading + "\n  - " + check
	after := agentRequests(reqs[folded:])
	if len(after) == 0 {
		t.Fatal("no agent request followed the fold")
	}
	for i, req := range after {
		if note := progressNoteOf(req); !strings.Contains(note, want) {
			t.Fatalf("request %d after the fold lacks the failing check:\n%s", i, note)
		}
	}
	all := agentRequests(reqs)
	headTools, _ := json.Marshal(all[0].Tools)
	for i, req := range all {
		tools, _ := json.Marshal(req.Tools)
		if string(tools) != string(headTools) || req.Messages[0].Content != all[0].Messages[0].Content {
			t.Fatalf("request %d moved the cache-stable prefix", i)
		}
	}

	writeCheckFixture(t, dir, "echo fixture-green\nexit 0")
	resumedRec := &progressEffectProvider{bulk: "ok", script: []*provider.ToolCall{runCheck("check-2")}}
	resumed := buildProgressEffect(t, dir, fmt.Sprintf("boot-failing-check-%d", progressKinds.Add(1)), resumedRec)
	defer resumed.Close()
	loaded, err := sessionstore.LoadSession(path)
	if err != nil {
		t.Fatalf("load: %v", err)
	}
	if err := resumed.Resume(loaded, path); err != nil {
		t.Fatalf("Resume: %v", err)
	}
	if err := resumed.Run(context.Background(), "run it again"); err != nil {
		t.Fatalf("Run after resume: %v", err)
	}
	resumedReqs := agentRequests(resumedRec.requests())
	requireCheckOutput(t, resumedReqs, "fixture-green")
	if note := progressNoteOf(resumedReqs[0]); !strings.Contains(note, want) {
		t.Fatalf("the resumed session forgot the failing check:\n%s", note)
	}
	if note := progressNoteOf(resumedReqs[len(resumedReqs)-1]); note == "" ||
		strings.Contains(note, failingChecksHeading) ||
		strings.Contains(note, "Checks that passed earlier in this session:") {
		t.Fatalf("a check that now passes is still reported as failing or spuriously passed:\n%s", note)
	}
}
