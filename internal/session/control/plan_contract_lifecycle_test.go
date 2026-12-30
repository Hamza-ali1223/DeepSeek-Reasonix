package control

import (
	"context"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/contract/tool"
	"reasonix/internal/runtime/agent"
	"reasonix/internal/runtime/plancontract"
	"reasonix/internal/state/sessionstore"
)

func TestPlanContractClearedOnRewindAndGatedOnBranch(t *testing.T) {
	dir := testenv.TempDir(t)
	sessDir := testenv.TempDir(t)
	prov := &recordingProvider{name: "exec", streams: [][]provider.Chunk{
		textTurn("first reply"),
		textTurn("second reply"),
	}}
	exec := agent.New(prov, tool.NewRegistry(), sessionstore.NewSession("sys"), agent.Options{}, event.Discard)
	c := New(Options{
		Runner:        exec,
		Executor:      exec,
		Sink:          event.Discard,
		SessionDir:    sessDir,
		WorkspaceRoot: dir,
		Label:         "test",
	})
	t.Cleanup(c.Close)
	c.SetFreshSessionPath(sessionstore.NewSessionPath(sessDir, "test"))

	if err := c.RunTurn(context.Background(), "turn 1"); err != nil {
		t.Fatalf("turn 1: %v", err)
	}

	plan := plancontract.Plan{
		ID:             "plan_turn2",
		Revision:       1,
		Objective:      "scoped change",
		ApprovedByUser: true,
		Steps: []plancontract.Step{{
			ID:            "plan_step_01",
			Title:         "edit target",
			VerifiedFiles: []string{"internal/pay/retry.go"},
		}},
	}
	exec.SetPlanContract(&plan)
	if err := c.RunTurn(context.Background(), "turn 2"); err != nil {
		t.Fatalf("turn 2: %v", err)
	}
	if _, ok, err := sessionstore.LoadPlanContract(c.SessionPath()); err != nil || !ok {
		t.Fatalf("sidecar after turn 2 = (ok=%v, err=%v), want persisted", ok, err)
	}

	// Branching at turn 0 (before turn 2) must not inherit turn 2's contract.
	beforeBranch, err := c.BranchAt(0, "before-plan")
	if err != nil {
		t.Fatalf("BranchAt(0): %v", err)
	}
	if _, ok, err := sessionstore.LoadPlanContract(beforeBranch); err != nil || ok {
		t.Fatalf("before-plan branch sidecar = (ok=%v, err=%v), want absent", ok, err)
	}

	// Branching at turn 1 (includes turn 2) must inherit the contract.
	afterBranch, err := c.BranchAt(1, "after-plan")
	if err != nil {
		t.Fatalf("BranchAt(1): %v", err)
	}
	if got, ok, err := sessionstore.LoadPlanContract(afterBranch); err != nil || !ok || got.ID != "plan_turn2" {
		t.Fatalf("after-plan branch sidecar = (%+v, ok=%v, err=%v), want plan_turn2", got, ok, err)
	}

	// Rewinding conversation to before turn 2 must clear memory and sidecar.
	rp, err := c.PrepareRewind(1, RewindConversation)
	if err != nil {
		t.Fatalf("PrepareRewind: %v", err)
	}
	res, err := c.CommitRewind(rp.PlanID)
	if err != nil {
		t.Fatalf("CommitRewind: %v", err)
	}
	if got := exec.PlanContract(); got != nil {
		t.Fatalf("PlanContract after rewind = %+v, want nil", got)
	}
	if _, ok, err := sessionstore.LoadPlanContract(c.SessionPath()); err != nil || ok {
		t.Fatalf("sidecar after rewind = (ok=%v, err=%v), want removed", ok, err)
	}

	// Undoing that rewind must restore both the in-memory contract and sidecar.
	if _, err := c.UndoRewind(res.TransactionID); err != nil {
		t.Fatalf("UndoRewind: %v", err)
	}
	if got := exec.PlanContract(); got == nil || got.ID != "plan_turn2" || !got.ApprovedByUser {
		t.Fatalf("PlanContract after UndoRewind = %+v, want plan_turn2 approved", got)
	}
	if got, ok, err := sessionstore.LoadPlanContract(c.SessionPath()); err != nil || !ok || got.ID != "plan_turn2" || !got.ApprovedByUser {
		t.Fatalf("sidecar after UndoRewind = (%+v, ok=%v, err=%v), want plan_turn2 approved", got, ok, err)
	}
}
