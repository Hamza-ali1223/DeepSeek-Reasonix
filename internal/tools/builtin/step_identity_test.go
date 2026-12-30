package builtin

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"reasonix/internal/safety/evidence"
)

func todoWriteArgs(t *testing.T, todos []evidence.TodoItem) json.RawMessage {
	t.Helper()
	args, err := json.Marshal(map[string]any{"todos": todos})
	if err != nil {
		t.Fatalf("marshal todos: %v", err)
	}
	return args
}

func ledgerWithTodos(todos []evidence.TodoItem) (context.Context, *evidence.Ledger) {
	ledger := evidence.NewLedger()
	ledger.Record(evidence.Receipt{ToolName: "todo_write", Success: true, Todos: todos})
	return evidence.WithLedger(context.Background(), ledger), ledger
}

// A replan is the case title-and-index identity cannot survive: a step is
// inserted above the current one and the current one is retitled. Its stable id
// must still resolve, because the completion attribution rides on it.
func TestCompleteStepResolvesStepIDAcrossAReplan(t *testing.T) {
	replanned := []evidence.TodoItem{
		{Content: "Change the DB", Status: "completed", StepID: "plan_step_01"},
		{Content: "Add the migration", Status: "in_progress", StepID: "plan_step_04"},
		{Content: "Change the API and its schema", Status: "pending", StepID: "plan_step_02"},
		{Content: "Write tests", Status: "pending", StepID: "plan_step_03"},
	}
	match, found := evidence.MatchStepID("plan_step_02", replanned)
	if !found {
		t.Fatal("step id must resolve after an insertion and a retitle")
	}
	if match.Index != 3 || match.Content != "Change the API and its schema" {
		t.Fatalf("match = %+v, want the retitled item at position 3", match)
	}
	if match.StepID != "plan_step_02" {
		t.Fatalf("match lost its step id: %+v", match)
	}
}

func TestCompleteStepPrefersStepIDOverTitleAndIndex(t *testing.T) {
	// step_index 1 and the title both point elsewhere; the id must win.
	got := completeStepIdentity("plan_step_02", "Change the DB", 1)
	if got != "plan_step_02" {
		t.Fatalf("identity = %q, want the step id", got)
	}
	if got := completeStepIdentity("", "Change the DB", 2); got != "2" {
		t.Fatalf("identity without an id = %q, want the index", got)
	}
	if got := completeStepIdentity("", "Change the DB", 0); got != "Change the DB" {
		t.Fatalf("identity without an id or index = %q, want the title", got)
	}
}

func TestCompleteStepCitesAvailableStepIDsWhenUnmatched(t *testing.T) {
	ctx, _ := ledgerWithTodos([]evidence.TodoItem{
		{Content: "Change the DB", Status: "in_progress", StepID: "plan_step_01"},
		{Content: "Change the API", Status: "pending", StepID: "plan_step_02"},
	})
	_, _, err := verifyTodoStep(ctx, "plan_step_99")
	if err == nil {
		t.Fatal("an unknown step id must not resolve")
	}
	for _, want := range []string{"plan_step_01", "plan_step_02"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("error should list available id %q: %v", want, err)
		}
	}
}

func TestTodoWriteRejectsDuplicateStepIDs(t *testing.T) {
	args := todoWriteArgs(t, []evidence.TodoItem{
		{Content: "one", Status: "in_progress", StepID: "plan_step_01"},
		{Content: "two", Status: "pending", StepID: "plan_step_01"},
	})
	_, err := (todoWrite{}).Execute(context.Background(), args)
	if err == nil || !strings.Contains(err.Error(), "reuses step_id") {
		t.Fatalf("duplicate step_id error = %v", err)
	}
}

func TestTodoWriteRejectsDroppingAnExistingStepID(t *testing.T) {
	ctx, _ := ledgerWithTodos([]evidence.TodoItem{
		{Content: "Change the DB", Status: "in_progress", StepID: "plan_step_01"},
		{Content: "Change the API", Status: "pending", StepID: "plan_step_02"},
	})
	partialDrop := todoWriteArgs(t, []evidence.TodoItem{
		{Content: "Change the DB", Status: "in_progress"},
		{Content: "Change the API", Status: "pending", StepID: "plan_step_02"},
	})
	if _, err := (todoWrite{}).Execute(ctx, partialDrop); err == nil || !strings.Contains(err.Error(), "plan_step_01") {
		t.Fatalf("partial dropped step_id error = %v", err)
	}
	allDropped := todoWriteArgs(t, []evidence.TodoItem{
		{Content: "Change the DB", Status: "in_progress"},
		{Content: "Update API endpoints", Status: "pending"},
	})
	if _, err := (todoWrite{}).Execute(ctx, allDropped); err == nil || !strings.Contains(err.Error(), "plan_step_01") {
		t.Fatalf("all dropped plan step_ids error = %v", err)
	}
}

func TestTodoWriteAcceptsARetitleThatKeepsTheStepID(t *testing.T) {
	ctx, _ := ledgerWithTodos([]evidence.TodoItem{
		{Content: "Fix authentication", Status: "in_progress", StepID: "plan_step_01"},
	})
	args := todoWriteArgs(t, []evidence.TodoItem{
		{Content: "Fix authentication refresh flow", Status: "in_progress", StepID: "plan_step_01"},
	})
	if _, err := (todoWrite{}).Execute(ctx, args); err != nil {
		t.Fatalf("a retitle that preserves the id must be accepted: %v", err)
	}
}

func TestTodoWriteKeepsFreehandListsWorkingWithoutIDs(t *testing.T) {
	ctx, _ := ledgerWithTodos([]evidence.TodoItem{
		{Content: "Add the parser", Status: "in_progress"},
	})
	args := todoWriteArgs(t, []evidence.TodoItem{
		{Content: "Add the parser", Status: "in_progress"},
		{Content: "Wire it up", Status: "pending"},
	})
	if _, err := (todoWrite{}).Execute(ctx, args); err != nil {
		t.Fatalf("a list that never had ids must keep working: %v", err)
	}
}

func TestTodoWriteAutoMintsAndInheritsStepIDs(t *testing.T) {
	initial := []evidence.TodoItem{
		{Content: "Add parser", Status: "in_progress"},
		{Content: "Add tests", Status: "pending"},
	}
	out, err := (todoWrite{}).Execute(context.Background(), todoWriteArgs(t, initial))
	if err != nil {
		t.Fatalf("initial freehand todo_write: %v", err)
	}
	for _, want := range []string{`"step_01"`, "[step_01] Add parser", "[step_02] Add tests"} {
		if !strings.Contains(out, want) {
			t.Fatalf("todo_write output = %q, want %q", out, want)
		}
	}

	// Follow-up refinement omits step_ids, rewords pending item 2, adds an
	// explicit id, and appends a new blank item: step_01 inherits, step_02 is
	// not recycled, and explicit ids stay untouched.
	prev := evidence.EnsureTodoStepIDs(initial, nil)
	refined := []evidence.TodoItem{
		{Content: "Add parser", Status: "in_progress"},
		{Content: "Add unit tests", Status: "pending"},
		{Content: "Custom step", Status: "pending", StepID: "step_03"},
		{Content: "Ship", Status: "pending"},
	}
	got := evidence.EnsureTodoStepIDs(refined, prev)
	wantIDs := []string{"step_01", "step_04", "step_03", "step_05"}
	for i, want := range wantIDs {
		if got[i].StepID != want {
			t.Fatalf("item %d (%q) StepID = %q, want %q", i+1, got[i].Content, got[i].StepID, want)
		}
	}

	// A 3rd refinement must advance monotonically past step_05 instead of
	// backfilling retired step_02.
	third := append(append([]evidence.TodoItem(nil), refined...), evidence.TodoItem{Content: "Verify", Status: "pending"})
	gotThird := evidence.EnsureTodoStepIDs(third, got)
	if gotThird[len(gotThird)-1].StepID != "step_06" {
		t.Fatalf("3rd call appended StepID = %q, want step_06 (must not recycle step_02)", gotThird[len(gotThird)-1].StepID)
	}

	// Valid ID-less refinement against a minted baseline succeeds without false
	// ID-mismatch errors and reports the newly minted id.
	ctx, _ := ledgerWithTodos(prev)
	followup := []evidence.TodoItem{
		{Content: "Add parser", Status: "in_progress"},
		{Content: "Add tests", Status: "pending"},
		{Content: "Ship it", Status: "pending"},
	}
	out, err = (todoWrite{}).Execute(ctx, todoWriteArgs(t, followup))
	if err != nil {
		t.Fatalf("freehand refinement failed: %v", err)
	}
	if !strings.Contains(out, "[step_03] Ship it") {
		t.Fatalf("refinement output = %q, want minted step_03", out)
	}
}
