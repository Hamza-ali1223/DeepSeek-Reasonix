package agent

import (
	"encoding/json"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/provider"
	"reasonix/internal/contract/tool"
	"reasonix/internal/runtime/plancontract"
	"reasonix/internal/state/sessionstore"
)

func scopedAgent(t *testing.T, plan *plancontract.Plan) *Agent {
	t.Helper()
	a := New(nil, tool.NewRegistry(), sessionstore.NewSession(""), Options{}, nil)
	a.SetPlanContract(plan)
	return a
}

func writeArgs(path string) json.RawMessage {
	return json.RawMessage(`{"path":"` + path + `","content":"x"}`)
}

// The question the user actually approved an answer to: is this write outside
// the plan they agreed on. The existing rule only asks whether a retry drifts
// from the call that failed, which says nothing about the plan.
func TestMutationOutsideThePlanEscapes(t *testing.T) {
	plan := plancontract.Plan{Objective: "o", Steps: []plancontract.Step{{
		Title:         "fix the retry race",
		VerifiedFiles: []string{"internal/pay/retry.go"},
	}}}.Normalize()
	a := scopedAgent(t, &plan)

	if a.mutationEscapesPlan("write_file", writeArgs("internal/model/billing/invoice.go")) != true {
		t.Fatal("a write the plan never named must read as leaving the approved scope")
	}
}

// A plan naming a file implies its directory is in play, which is how the test
// file beside it stays in scope.
func TestMutationBesideAPlannedFileStaysInScope(t *testing.T) {
	plan := plancontract.Plan{Objective: "o", Steps: []plancontract.Step{{
		Title:         "fix the retry race",
		VerifiedFiles: []string{"internal/pay/retry.go"},
	}}}.Normalize()
	a := scopedAgent(t, &plan)

	for _, path := range []string{"internal/pay/retry.go", "internal/pay/retry_test.go"} {
		if a.mutationEscapesPlan("write_file", writeArgs(path)) {
			t.Errorf("%s is inside the planned surface", path)
		}
	}
}

// A candidate path was inferred rather than read, but the plan still named it as
// where the work is expected — scope is an expectation, not a claim of fact.
func TestCandidatePathsCountAsScope(t *testing.T) {
	plan := plancontract.Plan{Objective: "o", Steps: []plancontract.Step{{
		Title:          "fix it",
		CandidateFiles: []string{"internal/assembly/boot/boot.go"},
	}}}.Normalize()
	a := scopedAgent(t, &plan)

	if a.mutationEscapesPlan("write_file", writeArgs("internal/assembly/boot/boot.go")) {
		t.Fatal("a candidate path is inside the planned surface")
	}
}

// Silence is not a claim that everything is out of bounds.
func TestNoPlanAndNoTouchpointsNeverEscape(t *testing.T) {
	if scopedAgent(t, nil).mutationEscapesPlan("write_file", writeArgs("anything.go")) {
		t.Error("an unplanned turn has no approved surface to leave")
	}
	silent := plancontract.Plan{Objective: "o", Steps: []plancontract.Step{{Title: "do it"}}}.Normalize()
	if scopedAgent(t, &silent).mutationEscapesPlan("write_file", writeArgs("anything.go")) {
		t.Error("a plan that named no touchpoints says nothing about scope")
	}
}

// Persisting a PlanContract must preserve host-assigned fields (ID, Revision,
// ApprovedByUser) via the storage envelope without allowing submit_plan to
// unmarshal those fields directly into plancontract.Plan.
func TestPlanContractPersistRoundTripKeepsSecurityBoundary(t *testing.T) {
	var forged plancontract.Plan
	if err := json.Unmarshal([]byte(`{"id":"forged","revision":9,"approved_by_user":true,"objective":"o","steps":[{"title":"s"}]}`), &forged); err != nil {
		t.Fatalf("unmarshal forged plan: %v", err)
	}
	if forged.ID != "" || forged.Revision != 0 || forged.ApprovedByUser {
		t.Fatalf("forged host fields leaked into Plan: %+v", forged)
	}

	path := testenv.TempDir(t) + "/sess.jsonl"
	sess := sessionstore.NewSession("sys")
	sess.Add(provider.Message{Role: provider.RoleUser, Content: "fix retry.go"})
	a := New(nil, tool.NewRegistry(), sess, Options{}, nil)
	a.BindSessionPath(path, false)

	plan := plancontract.Plan{
		ID:             "plan_host_1",
		Revision:       3,
		Objective:      "fix retry race",
		ApprovedByUser: true,
		Steps: []plancontract.Step{{
			ID:            "plan_step_01",
			Title:         "patch retry.go",
			VerifiedFiles: []string{"internal/pay/retry.go"},
		}},
	}
	a.SetPlanContract(&plan)

	restored := New(nil, tool.NewRegistry(), sess, Options{}, nil)
	restored.BindSessionPath(path, true)
	got := restored.PlanContract()
	if got == nil || got.ID != "plan_host_1" || got.Revision != 3 || !got.ApprovedByUser {
		t.Fatalf("restored PlanContract = %+v, want ID=plan_host_1 rev=3 approved=true", got)
	}
	if !restored.mutationEscapesPlan("write_file", writeArgs("internal/model/billing/invoice.go")) {
		t.Fatal("restored contract did not catch out-of-scope write")
	}

	// An unanchored contract on an empty session must not persist a zero-count sidecar.
	emptyPath := testenv.TempDir(t) + "/empty.jsonl"
	emptyAgent := New(nil, tool.NewRegistry(), sessionstore.NewSession(""), Options{}, nil)
	emptyAgent.BindSessionPath(emptyPath, false)
	emptyAgent.SetPlanContract(&plan)
	if _, ok, err := sessionstore.LoadPlanContract(emptyPath); err != nil || ok {
		t.Fatalf("empty session sidecar = (ok=%v, err=%v), want deferred until anchored", ok, err)
	}

	// A corrupted sidecar with null/empty plan payload must be rejected on load.
	corruptPath := testenv.TempDir(t) + "/corrupt.jsonl"
	if err := sessionstore.SavePlanContract(corruptPath, sessionstore.PlanContractState{
		Plan:              json.RawMessage(`null`),
		ID:                "plan_corrupt",
		CoveredCount:      1,
		CoveredPrefixHash: sessionstore.CoveredPrefixHash(sess.Snapshot(), 1),
	}); err != nil {
		t.Fatal(err)
	}
	corruptAgent := New(nil, tool.NewRegistry(), sess, Options{}, nil)
	corruptAgent.BindSessionPath(corruptPath, true)
	if got := corruptAgent.PlanContract(); got != nil {
		t.Fatalf("null plan sidecar loaded as %+v, want nil", got)
	}
}
