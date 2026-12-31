package clisession

import (
	"path/filepath"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/runtime/agent"
	"reasonix/internal/session/control"
	"reasonix/internal/state/sessionstore"
)

func TestBindRunResumesOnTheSessionsToolDelivery(t *testing.T) {
	dir := testenv.TempDir(t)
	path := filepath.Join(dir, "saved.jsonl")
	sess := sessionstore.NewSession("sys")
	sess.Add(provider.Message{Role: provider.RoleUser, Content: "hello"})
	if err := sess.Save(path); err != nil {
		t.Fatal(err)
	}
	if err := sessionstore.SetBranchToolDelivery(path, "full"); err != nil {
		t.Fatal(err)
	}
	loaded, err := sessionstore.LoadSession(path)
	if err != nil {
		t.Fatal(err)
	}
	exec := agent.New(nil, nil, sessionstore.NewSession("sys"), agent.Options{}, event.Discard)
	ctrl := control.New(control.Options{Executor: exec, SessionDir: dir, Label: "test"})
	defer ctrl.Close()
	leases := control.NewSessionLeaseKeeper()
	defer leases.Release()

	if err := BindRun(ctrl, leases, loaded, path); err != nil {
		t.Fatal(err)
	}
	if err := ctrl.Snapshot(); err != nil {
		t.Fatal(err)
	}
	meta, ok, err := sessionstore.LoadBranchMeta(path)
	if err != nil || !ok || meta.ToolDelivery != "full" || ctrl.ToolDelivery() != "full" {
		t.Fatalf("live %q, saved %q (ok=%v err=%v), want full", ctrl.ToolDelivery(), meta.ToolDelivery, ok, err)
	}
}
