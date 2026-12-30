package coordinator

import (
	"context"
	"testing"

	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/runtime/agent"
	"reasonix/internal/safety/evidence"
)

// A turn must never inherit the previous turn's plan: the executor-only route
// runs with no contract at all.
func TestCoordinatorClearsThePlanContractEachTurn(t *testing.T) {
	planner := &mockProvider{name: "planner", streams: submitPlanCall(e2ePlanArgs)}
	exec := &mockProvider{name: "executor", chunks: []provider.Chunk{
		{Type: provider.ChunkText, Text: "Done."},
		{Type: provider.ChunkDone},
	}}
	coord, executor := submitPlanCoordinator(t, planner, exec, event.Discard)

	if err := coord.Run(context.Background(), "fix the cache key"); err != nil {
		t.Fatalf("Run: %v", err)
	}
	if executor.PlanContract() == nil {
		t.Fatal("the approved plan never reached the executor's contract")
	}

	coord.plannerPolicy = func(context.Context, string) agent.PlannerDecision {
		return agent.PlannerDecision{Route: agent.PlannerRouteExecutorOnly, Reason: "test"}
	}
	if err := coord.Run(context.Background(), "just answer me"); err != nil {
		t.Fatalf("Run: %v", err)
	}
	if executor.PlanContract() != nil {
		t.Fatal("an executor-only turn inherited the previous turn's plan")
	}
}

func TestCoordinatorPreservesUnfinishedPlanContractAcrossContinuationTurn(t *testing.T) {
	planner := &mockProvider{name: "planner", streams: submitPlanCall(e2ePlanArgs)}
	exec := &mockProvider{name: "executor", streams: [][]provider.Chunk{
		{
			{Type: provider.ChunkText, Text: "Working on step 1."},
			{Type: provider.ChunkDone},
		},
		{
			{Type: provider.ChunkText, Text: "Still working."},
			{Type: provider.ChunkDone},
		},
	}}
	coord, executor := submitPlanCoordinator(t, planner, exec, event.Discard)
	if err := coord.Run(context.Background(), "fix the cache key"); err != nil {
		t.Fatalf("Run turn 1: %v", err)
	}
	first := executor.PlanContract()
	if first == nil {
		t.Fatal("expected active plan contract after turn 1")
	}
	executor.SeedTodoState([]evidence.TodoItem{{
		StepID:  first.Steps[0].ID,
		Content: first.Steps[0].Title,
		Status:  "in_progress",
	}})

	coord.plannerPolicy = func(context.Context, string) agent.PlannerDecision {
		return agent.PlannerDecision{Route: agent.PlannerRouteExecutorOnly, Reason: "continue"}
	}
	if err := coord.Run(context.Background(), "continue"); err != nil {
		t.Fatalf("Run turn 2: %v", err)
	}
	if got := executor.PlanContract(); got == nil || got.ID != first.ID {
		t.Fatalf("unfinished plan contract lost across continuation turn: got=%+v want ID=%q", got, first.ID)
	}
}
