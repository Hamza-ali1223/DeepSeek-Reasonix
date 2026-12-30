package agent

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"path/filepath"
	"sync/atomic"

	"reasonix/internal/contract/provider"
	"reasonix/internal/runtime/plancontract"
	"reasonix/internal/safety/evidence"
	"reasonix/internal/state/sessionstore"
)

type planContractState struct {
	plan          *plancontract.Plan
	anchorCount   int
	anchorHash    string
	anchorPending bool
	inRun         atomic.Bool
}

// SetPlanContract records the active plan contract (or clears it when nil) and
// mirrors the change to the session's plan-contract sidecar when bound.
func (a *Agent) SetPlanContract(plan *plancontract.Plan) {
	if a == nil {
		return
	}
	if plan == nil {
		a.sess.todoMu.Lock()
		a.planContract.plan = nil
		a.planContract.anchorCount = 0
		a.planContract.anchorHash = ""
		a.planContract.anchorPending = false
		a.sess.todoMu.Unlock()
		if path := a.SessionPath(); path != "" {
			if err := a.Session().RemovePlanContract(path); err != nil {
				slog.Warn("agent: remove plan contract", "path", path, "err", err)
			}
		}
		return
	}
	var msgs []provider.Message
	if sess := a.Session(); sess != nil {
		msgs = sess.Snapshot()
	}
	count := len(msgs)
	hash := sessionstore.CoveredPrefixHash(msgs, count)
	pending := !a.planContract.inRun.Load()
	copied := *plan
	a.sess.todoMu.Lock()
	a.planContract.plan = &copied
	a.planContract.anchorCount = count
	a.planContract.anchorHash = hash
	a.planContract.anchorPending = pending
	a.sess.todoMu.Unlock()
	// Defer persistence when no messages exist yet; anchorPlanContractToTranscript
	// publishes the sidecar once the turn's user message establishes count >= 1.
	if path := a.SessionPath(); path != "" && count > 0 && hash != "" {
		a.persistPlanContract(path, copied, count, hash)
	}
}

// PlanContract is the active plan contract, or nil for none.
func (a *Agent) PlanContract() *plancontract.Plan {
	if a == nil {
		return nil
	}
	a.sess.todoMu.Lock()
	defer a.sess.todoMu.Unlock()
	if a.planContract.plan == nil {
		return nil
	}
	copied := *a.planContract.plan
	return &copied
}

// HasIncompletePlanContract reports whether an active plan contract still has
// unfinished canonical steps. Coordinator uses this on executor-only follow-ups
// so unfinished plans survive while completed todo-less turns do not leak.
func (a *Agent) HasIncompletePlanContract() bool {
	return a.PlanContract() != nil && a.hasIncompleteCanonicalCriteria()
}

// SnapshotPlanContractState captures the active plan contract and its anchor
// for transactional undo/rollback (e.g., conversation rewind).
func (a *Agent) SnapshotPlanContractState() (sessionstore.PlanContractState, bool) {
	if a == nil {
		return sessionstore.PlanContractState{}, false
	}
	a.sess.todoMu.Lock()
	if a.planContract.plan == nil {
		a.sess.todoMu.Unlock()
		return sessionstore.PlanContractState{}, false
	}
	plan := *a.planContract.plan
	count := a.planContract.anchorCount
	hash := a.planContract.anchorHash
	a.sess.todoMu.Unlock()
	raw, err := json.Marshal(plan)
	if err != nil {
		return sessionstore.PlanContractState{}, false
	}
	return sessionstore.PlanContractState{
		Plan:              raw,
		ID:                plan.ID,
		Revision:          plan.Revision,
		ApprovedByUser:    plan.ApprovedByUser,
		CoveredCount:      count,
		CoveredPrefixHash: hash,
	}, true
}

// RestorePlanContractState reinstalls a previously snapshotted plan contract
// (such as after UndoRewind) when it still matches the current transcript.
func (a *Agent) RestorePlanContractState(st sessionstore.PlanContractState) {
	if a == nil {
		return
	}
	plan, ok := decodePlanContractState(st)
	if !ok {
		a.clearPlanContractInMemory()
		return
	}
	var msgs []provider.Message
	if sess := a.Session(); sess != nil {
		msgs = sess.Snapshot()
	}
	if !sessionstore.PlanContractMatchesTranscript(st, msgs) || planStepsAllCompleted(plan, a.CanonicalTodoState()) {
		a.clearPlanContractInMemory()
		return
	}
	a.sess.todoMu.Lock()
	a.planContract.plan = &plan
	a.planContract.anchorCount = st.CoveredCount
	a.planContract.anchorHash = st.CoveredPrefixHash
	a.planContract.anchorPending = false
	a.sess.todoMu.Unlock()
	if path := a.SessionPath(); path != "" {
		a.persistPlanContract(path, plan, st.CoveredCount, st.CoveredPrefixHash)
	}
}

// RevalidatePlanContract clears the active plan contract and its sidecar when
// the transcript has been truncated before the point the contract was anchored.
func (a *Agent) RevalidatePlanContract() {
	if a == nil {
		return
	}
	a.sess.todoMu.Lock()
	if a.planContract.plan == nil {
		a.sess.todoMu.Unlock()
		return
	}
	st := sessionstore.PlanContractState{
		CoveredCount:      a.planContract.anchorCount,
		CoveredPrefixHash: a.planContract.anchorHash,
	}
	a.sess.todoMu.Unlock()
	var msgs []provider.Message
	if sess := a.Session(); sess != nil {
		msgs = sess.Snapshot()
	}
	if !sessionstore.PlanContractMatchesTranscript(st, msgs) {
		a.SetPlanContract(nil)
	}
}

func (a *Agent) persistPlanContract(path string, plan plancontract.Plan, count int, hash string) {
	raw, err := json.Marshal(plan)
	if err != nil {
		slog.Warn("agent: marshal plan contract", "path", path, "err", err)
		return
	}
	st := sessionstore.PlanContractState{
		Plan:              raw,
		ID:                plan.ID,
		Revision:          plan.Revision,
		ApprovedByUser:    plan.ApprovedByUser,
		CoveredCount:      count,
		CoveredPrefixHash: hash,
	}
	if err := a.Session().SavePlanContract(path, st); err != nil {
		slog.Warn("agent: save plan contract", "path", path, "err", err)
	}
}

func (a *Agent) anchorPlanContractToTranscript() {
	if a == nil {
		return
	}
	a.sess.todoMu.Lock()
	if a.planContract.plan == nil || !a.planContract.anchorPending {
		a.sess.todoMu.Unlock()
		return
	}
	plan := *a.planContract.plan
	a.planContract.anchorPending = false
	a.sess.todoMu.Unlock()

	var msgs []provider.Message
	if sess := a.Session(); sess != nil {
		msgs = sess.Snapshot()
	}
	count := len(msgs)
	hash := sessionstore.CoveredPrefixHash(msgs, count)

	a.sess.todoMu.Lock()
	if a.planContract.plan == nil || a.planContract.plan.ID != plan.ID || a.planContract.plan.Revision != plan.Revision {
		a.sess.todoMu.Unlock()
		return
	}
	a.planContract.anchorCount = count
	a.planContract.anchorHash = hash
	a.sess.todoMu.Unlock()

	if path := a.SessionPath(); path != "" {
		a.persistPlanContract(path, plan, count, hash)
	}
}

func (a *Agent) clearPendingPlanContractAnchor() {
	if a == nil {
		return
	}
	a.sess.todoMu.Lock()
	a.planContract.anchorPending = false
	a.sess.todoMu.Unlock()
}

func (a *Agent) clearPlanContractInMemory() {
	if a == nil {
		return
	}
	a.sess.todoMu.Lock()
	a.planContract.plan = nil
	a.planContract.anchorCount = 0
	a.planContract.anchorHash = ""
	a.planContract.anchorPending = false
	a.sess.todoMu.Unlock()
}

func (a *Agent) loadPlanContractSidecar(sessionPath string) {
	if a == nil || sessionPath == "" {
		a.clearPlanContractInMemory()
		return
	}
	st, ok, err := sessionstore.LoadPlanContract(sessionPath)
	if err != nil {
		slog.Warn("agent: load plan contract", "path", sessionPath, "err", err)
		a.clearPlanContractInMemory()
		return
	}
	if !ok {
		a.clearPlanContractInMemory()
		return
	}
	plan, ok := decodePlanContractState(st)
	if !ok {
		slog.Warn("agent: decode plan contract payload", "path", sessionPath)
		a.clearPlanContractInMemory()
		return
	}

	var msgs []provider.Message
	if sess := a.Session(); sess != nil {
		msgs = sess.Snapshot()
	}
	if !sessionstore.PlanContractMatchesTranscript(st, msgs) || planStepsAllCompleted(plan, a.CanonicalTodoState()) {
		a.clearPlanContractInMemory()
		return
	}
	a.sess.todoMu.Lock()
	a.planContract.plan = &plan
	a.planContract.anchorCount = st.CoveredCount
	a.planContract.anchorHash = st.CoveredPrefixHash
	a.planContract.anchorPending = false
	a.sess.todoMu.Unlock()
}

func decodePlanContractState(st sessionstore.PlanContractState) (plancontract.Plan, bool) {
	if len(bytes.TrimSpace(st.Plan)) == 0 {
		return plancontract.Plan{}, false
	}
	var plan plancontract.Plan
	if err := json.Unmarshal(st.Plan, &plan); err != nil {
		return plancontract.Plan{}, false
	}
	if len(plan.Steps) == 0 {
		return plancontract.Plan{}, false
	}
	plan.ID = st.ID
	plan.Revision = st.Revision
	plan.ApprovedByUser = st.ApprovedByUser
	return plan, true
}

func (a *Agent) clearPlanContractIfFulfilled(todos []evidence.TodoItem) {
	plan := a.PlanContract()
	if plan == nil {
		return
	}
	if planStepsAllCompleted(*plan, todos) {
		a.SetPlanContract(nil)
	}
}

func planStepsAllCompleted(plan plancontract.Plan, todos []evidence.TodoItem) bool {
	if len(plan.Steps) == 0 || len(todos) == 0 || len(evidence.IncompleteTodos(todos)) > 0 {
		return false
	}
	completed := make(map[string]bool, len(todos))
	for _, todo := range todos {
		if todo.StepID != "" && canonicalTodoStatus(todo.Status) == "completed" {
			completed[todo.StepID] = true
		}
	}
	for _, step := range plan.Steps {
		if step.ID == "" || !completed[step.ID] {
			return false
		}
	}
	return true
}

// withContractState attaches what a tool call needs to check a claim against the
// approved work: the canonical task list, and the criterion ids a proof may
// cite. They travel together because both answer "does this claim name
// something real".
func (a *Agent) withContractState(ctx context.Context) context.Context {
	return evidence.WithTodoState(ctx, a.CanonicalTodoState())
}

// mutationEscapesPlan reports whether a pending write touches a path the
// approved plan never named. A plan that named no touchpoints says nothing
// about scope, so nothing escapes it: silence is not a claim that everything is
// out of bounds. Directory containment counts — a plan naming a file implies
// its directory is in play, which is how a test file beside it stays in scope.
func (a *Agent) mutationEscapesPlan(toolName string, args json.RawMessage) bool {
	plan := a.PlanContract()
	if plan == nil {
		return false
	}
	allowed := map[string]bool{}
	for _, step := range plan.Steps {
		for _, p := range append(append([]string{}, step.VerifiedFiles...), step.CandidateFiles...) {
			clean := filepath.Clean(p)
			allowed[clean] = true
			allowed[filepath.Dir(clean)] = true
		}
	}
	if len(allowed) == 0 {
		return false
	}
	for _, p := range evidence.ReceiptFromToolCall(toolName, args, false, evidence.ToolFacts{ReadOnly: true}).Paths {
		clean := filepath.Clean(p)
		if !allowed[clean] && !allowed[filepath.Dir(clean)] {
			return true
		}
	}
	return false
}
