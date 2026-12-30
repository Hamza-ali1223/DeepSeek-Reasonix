package sessionstore

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/provider"
)

func TestPlanContractRoundTripLegacyAndUnsupportedSchema(t *testing.T) {
	dir := testenv.TempDir(t)
	missing := filepath.Join(dir, "legacy.jsonl")
	if _, ok, err := LoadPlanContract(missing); err != nil || ok {
		t.Fatalf("missing sidecar = (ok=%v, err=%v), want (false, nil)", ok, err)
	}

	path := filepath.Join(dir, "sess.jsonl")
	msgs := []provider.Message{{Role: provider.RoleUser, Content: "fix retry.go"}}
	payload := json.RawMessage(`{"objective":"fix retry race","steps":[{"id":"plan_step_01","title":"patch retry.go","verified_files":["internal/pay/retry.go"]}]}`)
	st := PlanContractState{
		Plan:              payload,
		ID:                "plan_abc123",
		Revision:          2,
		ApprovedByUser:    true,
		CoveredCount:      len(msgs),
		CoveredPrefixHash: CoveredPrefixHash(msgs, len(msgs)),
	}
	if err := SavePlanContract(path, st); err != nil {
		t.Fatalf("SavePlanContract: %v", err)
	}
	got, ok, err := LoadPlanContract(path)
	if err != nil || !ok {
		t.Fatalf("LoadPlanContract = (ok=%v, err=%v), want ok", ok, err)
	}
	if got.ID != "plan_abc123" || got.Revision != 2 || !got.ApprovedByUser {
		t.Fatalf("envelope host fields = (%q, %d, %v), want (plan_abc123, 2, true)", got.ID, got.Revision, got.ApprovedByUser)
	}
	if !PlanContractMatchesTranscript(got, msgs) {
		t.Fatal("PlanContractMatchesTranscript = false for matching prefix")
	}
	if PlanContractMatchesTranscript(PlanContractState{CoveredCount: 0}, msgs) {
		t.Fatal("PlanContractMatchesTranscript = true for zero-anchored contract; must fail closed")
	}
	if PlanContractMatchesTranscript(PlanContractState{CoveredCount: 0}, nil) {
		t.Fatal("PlanContractMatchesTranscript = true for zero-anchored contract on empty transcript; must fail closed")
	}

	future := filepath.Join(dir, "future.jsonl")
	if err := os.WriteFile(PlanContractPath(future), []byte(`{"schema_version":99}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, ok, err := LoadPlanContract(future); ok || !errors.Is(err, ErrPlanContractSchemaUnsupported) {
		t.Fatalf("future schema = (ok=%v, err=%v), want ErrPlanContractSchemaUnsupported", ok, err)
	}
}

func TestInheritPlanContractRespectsForkBoundary(t *testing.T) {
	dir := testenv.TempDir(t)
	src := filepath.Join(dir, "src.jsonl")
	turn1 := []provider.Message{
		{Role: provider.RoleUser, Content: "hello"},
		{Role: provider.RoleAssistant, Content: "hi"},
	}
	turn2 := append(append([]provider.Message(nil), turn1...),
		provider.Message{Role: provider.RoleUser, Content: "implement plan"},
	)
	if err := SavePlanContract(src, PlanContractState{
		Plan:              json.RawMessage(`{"objective":"patch retry","steps":[{"id":"plan_step_01","title":"edit retry.go"}]}`),
		ID:                "plan_1",
		Revision:          1,
		ApprovedByUser:    true,
		CoveredCount:      len(turn2),
		CoveredPrefixHash: CoveredPrefixHash(turn2, len(turn2)),
	}); err != nil {
		t.Fatal(err)
	}

	beforeBranch := filepath.Join(dir, "before.jsonl")
	if InheritPlanContract(src, beforeBranch, turn1) {
		t.Fatal("branch before plan anchor must not inherit plan contract")
	}
	if _, ok, err := LoadPlanContract(beforeBranch); err != nil || ok {
		t.Fatalf("beforeBranch sidecar = (ok=%v, err=%v), want absent", ok, err)
	}

	afterBranch := filepath.Join(dir, "after.jsonl")
	if !InheritPlanContract(src, afterBranch, turn2) {
		t.Fatal("branch after plan anchor must inherit plan contract")
	}
	got, ok, err := LoadPlanContract(afterBranch)
	if err != nil || !ok || !got.ApprovedByUser || got.ID != "plan_1" {
		t.Fatalf("afterBranch LoadPlanContract = (%+v, %v, %v)", got, ok, err)
	}
}
