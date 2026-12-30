package boot

import (
	"context"
	"encoding/json"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/runtime/agent"
	"reasonix/internal/safety/evidence"
	"reasonix/internal/session/control"
	"reasonix/internal/state/sessionstore"
)

type spyRecoveryGate struct {
	mu        sync.Mutex
	proposals []agent.RecoveryProposal
}

func (g *spyRecoveryGate) ObserveResult(context.Context, agent.RecoveryObservation) string {
	return ""
}

func (g *spyRecoveryGate) BeforeMutation(_ context.Context, p agent.RecoveryProposal) (agent.RecoveryDecision, error) {
	g.mu.Lock()
	g.proposals = append(g.proposals, p)
	g.mu.Unlock()
	return agent.RecoveryDecision{Allow: true}, nil
}

func (g *spyRecoveryGate) expandedScopeFor(toolName string) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	for _, p := range g.proposals {
		if p.Tool == toolName && p.ExpandedScope {
			return true
		}
	}
	return false
}

type restartPlanScript struct {
	mu       sync.Mutex
	role     string
	planArgs string
	calls    []plannedCall
	step     int
}

func (s *restartPlanScript) Name() string { return "boot-plan-restart-" + s.role }

func (s *restartPlanScript) Stream(_ context.Context, _ provider.Request) (<-chan provider.Chunk, error) {
	s.mu.Lock()
	idx := s.step
	s.step++
	s.mu.Unlock()
	ch := make(chan provider.Chunk, 2)
	switch {
	case s.role == "planner" && idx == 0:
		ch <- provider.Chunk{Type: provider.ChunkToolCall, ToolCall: &provider.ToolCall{
			ID:        "plan-submit-1",
			Name:      "submit_plan",
			Arguments: s.planArgs,
		}}
	case s.role == "planner":
		ch <- provider.Chunk{Type: provider.ChunkText, Text: "Plan submitted."}
	case idx < len(s.calls):
		c := s.calls[idx]
		raw, _ := json.Marshal(c.args)
		ch <- provider.Chunk{Type: provider.ChunkToolCall, ToolCall: &provider.ToolCall{
			ID:        c.name + "-" + string(rune('a'+idx)),
			Name:      c.name,
			Arguments: string(raw),
		}}
	default:
		ch <- provider.Chunk{Type: provider.ChunkText, Text: "done"}
	}
	ch <- provider.Chunk{Type: provider.ChunkDone}
	close(ch)
	return ch, nil
}

// TestEffectPlanContractSurvivesRestartThroughRealBuild proves that an approved
// PlanContract persists across a full controller restart, keeps scope-escape
// detection active on out-of-scope writes, and clears once all steps complete.
func TestEffectPlanContractSurvivesRestartThroughRealBuild(t *testing.T) {
	isolateConfigHome(t)
	dir := robustTempDir(t)
	t.Chdir(dir)
	sessionsDir := filepath.Join(dir, "sessions")

	planArgs := `{
		"objective": "Fix retry race",
		"steps": [
			{"id": "plan_step_01", "title": "Patch retry.go", "verified_files": ["internal/pay/retry.go"]},
			{"id": "plan_step_02", "title": "Verify retry fix", "verified_files": ["internal/pay/retry.go"]}
		]
	}`

	kind1 := uniqueKind("boot-plan-restart-1")
	planner1 := &restartPlanScript{role: "planner", planArgs: planArgs}
	exec1 := &restartPlanScript{
		role: "executor",
		calls: []plannedCall{
			{
				name: "todo_write",
				args: map[string]any{
					"todos": []map[string]any{
						{"step_id": "plan_step_01", "content": "Patch retry.go", "status": "in_progress"},
						{"step_id": "plan_step_02", "content": "Verify retry fix", "status": "pending"},
					},
				},
			},
		},
	}
	provider.Register(kind1, func(cfg provider.Config) (provider.Provider, error) {
		if cfg.Model == "planner-model" {
			return planner1, nil
		}
		return exec1, nil
	})
	writePlanRestartConfig(t, dir, kind1)
	approveWorkspace(t, dir)

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()

	ctrl1, err := Build(ctx, Options{Sink: event.Discard, SessionDir: sessionsDir, WorkspaceRoot: dir})
	if err != nil {
		t.Fatalf("Build ctrl1: %v", err)
	}
	sessPath := sessionstore.NewSessionPath(ctrl1.SessionDir(), ctrl1.Label())
	ctrl1.SetFreshSessionPath(sessPath)
	ctrl1.SetToolApprovalMode(control.ToolApprovalYolo)

	if err := ctrl1.Run(ctx, control.PlannerRouteMarker+" fix retry race"); err != nil {
		t.Fatalf("ctrl1 Run: %v", err)
	}
	origPlan := ctrl1.Executor().PlanContract()
	if origPlan == nil {
		t.Fatal("ctrl1 active PlanContract = nil after unfinished plan turn")
	}
	if err := ctrl1.Snapshot(); err != nil {
		t.Fatalf("ctrl1 Snapshot: %v", err)
	}
	ctrl1.Close()

	// Simulate full process restart with a fresh boot.Build controller and new providers.
	kind2 := uniqueKind("boot-plan-restart-2")
	planner2 := &restartPlanScript{role: "planner", planArgs: planArgs}
	exec2 := &restartPlanScript{
		role: "executor",
		calls: []plannedCall{
			{
				name: "write_file",
				args: map[string]any{
					"path":    "internal/model/billing/invoice.go",
					"content": "package billing\n",
				},
			},
		},
	}
	provider.Register(kind2, func(cfg provider.Config) (provider.Provider, error) {
		if cfg.Model == "planner-model" {
			return planner2, nil
		}
		return exec2, nil
	})
	writePlanRestartConfig(t, dir, kind2)
	approveWorkspace(t, dir)

	ctrl2, err := Build(ctx, Options{Sink: event.Discard, SessionDir: sessionsDir, WorkspaceRoot: dir})
	if err != nil {
		t.Fatalf("Build ctrl2: %v", err)
	}
	defer ctrl2.Close()
	ctrl2.SetToolApprovalMode(control.ToolApprovalYolo)

	loaded, err := sessionstore.LoadSession(sessPath)
	if err != nil {
		t.Fatalf("LoadSession: %v", err)
	}
	ctrl2.Resume(loaded, sessPath)

	restored := ctrl2.Executor().PlanContract()
	if restored == nil || restored.ID != origPlan.ID || restored.Revision != origPlan.Revision {
		t.Fatalf("restored PlanContract = %+v, want ID=%q rev=%d", restored, origPlan.ID, origPlan.Revision)
	}

	spy := &spyRecoveryGate{}
	ctrl2.Executor().SetRecoveryGate(spy)

	if err := ctrl2.Run(ctx, "continue"); err != nil {
		t.Fatalf("ctrl2 Run: %v", err)
	}
	if !spy.expandedScopeFor("write_file") {
		t.Fatalf("out-of-scope write_file after restart did not set ExpandedScope=true (proposals=%+v, plan=%+v)", spy.proposals, ctrl2.Executor().PlanContract())
	}
	ctrl2.Executor().ReplaceTodoState([]evidence.TodoItem{
		{StepID: "plan_step_01", Content: "Patch retry.go", Status: "completed"},
		{StepID: "plan_step_02", Content: "Verify retry fix", Status: "completed"},
	})
	if got := ctrl2.Executor().PlanContract(); got != nil {
		t.Fatalf("PlanContract after all steps completed = %+v, want nil", got)
	}
	if _, ok, err := sessionstore.LoadPlanContract(sessPath); err != nil || ok {
		t.Fatalf("plan-contract sidecar after completion = (ok=%v, err=%v), want removed", ok, err)
	}
}

func writePlanRestartConfig(t *testing.T, dir, kind string) {
	t.Helper()
	writeFile(t, dir, "reasonix.toml", `
default_model = "executor"

[agent]
planner_model = "planner"

[codegraph]
enabled = false

[[providers]]
name = "executor"
kind = "`+kind+`"
model = "executor-model"

[[providers]]
name = "planner"
kind = "`+kind+`"
model = "planner-model"
`)
}
