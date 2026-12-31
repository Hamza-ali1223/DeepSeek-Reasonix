package control

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/runtime/agent"
	"reasonix/internal/state/sessionstore"
)

func toolDeliveryController(t *testing.T, dir string) *Controller {
	t.Helper()
	exec := agent.New(nil, nil, sessionstore.NewSession("sys"), agent.Options{}, event.Discard)
	c := New(Options{Executor: exec, SessionDir: dir, Label: "test"})
	t.Cleanup(c.Close)
	return c
}

func savedToolDeliverySession(t *testing.T, dir, name, mode string) (string, *sessionstore.Session) {
	t.Helper()
	path := filepath.Join(dir, name+".jsonl")
	sess := sessionstore.NewSession("sys")
	sess.Add(provider.Message{Role: provider.RoleUser, Content: name})
	sess.Add(provider.Message{Role: provider.RoleAssistant, Content: "partial"})
	if err := sess.Save(path); err != nil {
		t.Fatal(err)
	}
	if err := sessionstore.SetBranchToolDelivery(path, mode); err != nil {
		t.Fatal(err)
	}
	loaded, err := sessionstore.LoadSession(path)
	if err != nil {
		t.Fatal(err)
	}
	return path, loaded
}

func assertToolDelivery(t *testing.T, c *Controller, path, want string) {
	t.Helper()
	if got := c.ToolDelivery(); got != want {
		t.Errorf("live tool delivery = %q, want %s", got, want)
	}
	meta, ok, err := sessionstore.LoadBranchMeta(path)
	if err != nil || !ok || meta.ToolDelivery != want {
		t.Errorf("saved tool delivery = %q (ok=%v err=%v), want %s", meta.ToolDelivery, ok, err, want)
	}
}

// Recovering an interrupted turn saves the session before Resume returns.
func TestResumeRestoresToolDeliveryBeforeCrashRecoverySaves(t *testing.T) {
	dir := testenv.TempDir(t)
	path, _ := savedToolDeliverySession(t, dir, "crashed", "full")
	if err := sessionstore.MarkSessionInFlightTurn(path, 1, true); err != nil {
		t.Fatal(err)
	}
	loaded, err := sessionstore.LoadSession(path)
	if err != nil {
		t.Fatal(err)
	}
	c := toolDeliveryController(t, dir)
	if err := c.Resume(loaded, path); err != nil {
		t.Fatal(err)
	}
	meta, _, err := sessionstore.LoadBranchMeta(path)
	if err != nil || meta.InFlightTurn != nil {
		t.Fatalf("recovery did not run: marker=%v err=%v", meta.InFlightTurn, err)
	}
	assertToolDelivery(t, c, path, "full")
}

func TestResumeWithoutARecordedToolDeliveryIsMinimal(t *testing.T) {
	dir := testenv.TempDir(t)
	path, loaded := savedToolDeliverySession(t, dir, "legacy", "")
	c := toolDeliveryController(t, dir)
	c.RestoreToolDelivery("full")
	if err := c.Resume(loaded, path); err != nil {
		t.Fatal(err)
	}
	if got := c.ToolDelivery(); got != "minimal" {
		t.Fatalf("tool delivery = %q, want minimal", got)
	}
}

// An unreadable sidecar leaves the mode unknown. The session still opens, but
// saving the fallback would replace the mode the sidecar holds.
func TestResumeWithAnUnreadableSidecarNeverRecordsTheFallback(t *testing.T) {
	dir := testenv.TempDir(t)
	path, loaded := savedToolDeliverySession(t, dir, "torn", "full")
	sidecar := sessionstore.BranchMetaPath(path)
	intact, err := os.ReadFile(sidecar)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(sidecar, intact[:len(intact)/2], 0o600); err != nil {
		t.Fatal(err)
	}
	c := toolDeliveryController(t, dir)
	if err := c.Resume(loaded, path); err != nil {
		t.Fatalf("an unreadable sidecar must not stop the session opening: %v", err)
	}
	if got := c.ToolDelivery(); got != "minimal" {
		t.Fatalf("tool delivery = %q, want the minimal fallback", got)
	}
	if got := c.recordedToolDelivery(); got != "" {
		t.Fatalf("a save would record %q for an unknown mode", got)
	}
	if err := os.WriteFile(sidecar, intact, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := c.Snapshot(); err != nil {
		t.Fatal(err)
	}
	rebuilt := toolDeliveryController(t, dir)
	rebuilt.AdoptHistory(c.History(), path)
	rebuilt.InheritLifecycleFrom(c)
	if err := rebuilt.Snapshot(); err != nil {
		t.Fatal(err)
	}
	meta, ok, err := sessionstore.LoadBranchMeta(path)
	if err != nil || !ok || meta.ToolDelivery != "full" {
		t.Fatalf("saved tool delivery = %q (ok=%v err=%v), want full", meta.ToolDelivery, ok, err)
	}
}

func TestRefusedResumeLeavesToolDeliveryAlone(t *testing.T) {
	dir := testenv.TempDir(t)
	path, loaded := savedToolDeliverySession(t, dir, "target", "full")
	c := toolDeliveryController(t, dir)
	if err := c.beginRotation(); err != nil {
		t.Fatal(err)
	}
	err := c.Resume(loaded, path)
	c.endRotation()
	if !errors.Is(err, errRotationInProgress) {
		t.Fatalf("Resume = %v, want errRotationInProgress", err)
	}
	if got := c.ToolDelivery(); got != "minimal" {
		t.Fatalf("a refused resume changed tool delivery to %q", got)
	}
}

func TestSwitchBranchFollowsEachBranchsToolDelivery(t *testing.T) {
	dir := testenv.TempDir(t)
	full, _ := savedToolDeliverySession(t, dir, "full-chat", "full")
	minimal, loaded := savedToolDeliverySession(t, dir, "minimal-chat", "minimal")
	c := toolDeliveryController(t, dir)
	if err := c.Resume(loaded, minimal); err != nil {
		t.Fatal(err)
	}
	for _, step := range []struct{ path, mode string }{{full, "full"}, {minimal, "minimal"}} {
		if _, err := c.SwitchBranch(sessionstore.BranchID(step.path)); err != nil {
			t.Fatal(err)
		}
		if err := c.Snapshot(); err != nil {
			t.Fatal(err)
		}
		assertToolDelivery(t, c, step.path, step.mode)
	}
	if meta, _, err := sessionstore.LoadBranchMeta(full); err != nil || meta.ToolDelivery != "full" {
		t.Fatalf("leaving the full chat changed it to %q (%v)", meta.ToolDelivery, err)
	}
}

func TestBranchKeepsToolDelivery(t *testing.T) {
	dir := testenv.TempDir(t)
	path, loaded := savedToolDeliverySession(t, dir, "source", "full")
	c := toolDeliveryController(t, dir)
	if err := c.Resume(loaded, path); err != nil {
		t.Fatal(err)
	}
	child, err := c.Branch("child")
	if err != nil {
		t.Fatal(err)
	}
	assertToolDelivery(t, c, child, "full")
}

// A rebuild re-binds a conversation whose live mode is ahead of the disk.
func TestAdoptHistoryKeepsTheLiveToolDelivery(t *testing.T) {
	dir := testenv.TempDir(t)
	c := toolDeliveryController(t, dir)
	c.RestoreToolDelivery("full")
	c.AdoptHistory([]provider.Message{
		{Role: provider.RoleSystem, Content: "sys"},
		{Role: provider.RoleUser, Content: "hello"},
	}, filepath.Join(dir, "unsaved.jsonl"))
	if got := c.ToolDelivery(); got != "full" {
		t.Fatalf("tool delivery = %q, want full", got)
	}
}

func TestChoosingAToolDeliveryReplacesAnUnknownOne(t *testing.T) {
	for _, mode := range []string{"full", "minimal"} {
		c := toolDeliveryController(t, testenv.TempDir(t))
		c.applyToolDelivery("")
		if err := c.SetToolDelivery(mode); err != nil {
			t.Fatal(err)
		}
		if got := c.recordedToolDelivery(); got != mode {
			t.Fatalf("a save would record %q, want the chosen %s", got, mode)
		}
	}
}
