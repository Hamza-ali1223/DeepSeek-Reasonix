package cli

import (
	"path/filepath"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/provider"
	"reasonix/internal/state/sessionstore"
)

func TestSessionCopyKeepsToolDelivery(t *testing.T) {
	src := filepath.Join(testenv.TempDir(t), "source.jsonl")
	sess := sessionstore.NewSession("sys")
	sess.Add(provider.Message{Role: provider.RoleUser, Content: "hello"})
	if err := sess.Save(src); err != nil {
		t.Fatal(err)
	}
	if err := sessionstore.SetBranchToolDelivery(src, "full"); err != nil {
		t.Fatal(err)
	}
	copied, err := copySessionForWriting(src)
	if err != nil {
		t.Fatal(err)
	}
	meta, ok, err := sessionstore.LoadBranchMeta(copied)
	if err != nil || !ok || meta.ToolDelivery != "full" {
		t.Fatalf("copy tool delivery = %q (ok=%v err=%v), want full", meta.ToolDelivery, ok, err)
	}
	if err := sessionstore.SetBranchToolDelivery(copied, "minimal"); err != nil {
		t.Fatal(err)
	}
	if source, _, err := sessionstore.LoadBranchMeta(src); err != nil || source.ToolDelivery != "full" {
		t.Fatalf("writing the copy changed the source to %q (%v)", source.ToolDelivery, err)
	}
}
