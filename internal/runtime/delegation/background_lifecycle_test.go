package delegation

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/contract/tool"
	"reasonix/internal/runtime/agent"
	"reasonix/internal/safety/evidence"
	"reasonix/internal/state/sessionstore"
	"reasonix/internal/tools/jobs"
)

type cancellationProvider struct{}

func (cancellationProvider) Name() string { return "blocking" }

func (cancellationProvider) Stream(ctx context.Context, _ provider.Request) (<-chan provider.Chunk, error) {
	ch := make(chan provider.Chunk)
	go func() {
		<-ctx.Done()
		close(ch)
	}()
	return ch, nil
}

func TestBackgroundJobCancellationEndsTheChild(t *testing.T) {
	jm := jobs.NewManager(event.Discard)
	t.Cleanup(func() { jm.CloseWithGrace(2 * time.Second) })
	registry := tool.NewRegistry()
	registry.Add(fakeTool{name: "read_file", readOnly: true})
	runner := &Runner{RunnerOptions{
		Registry: registry, MaxDepth: 2,
		Provider: cancellationProvider{}, Store: NewSubagentStore(testenv.TempDir(t)),
		SystemPrompt: "sys",
		RunOptions:   func(context.Context, int, *provider.Pricing, int, int) agent.Options { return agent.Options{} },
	}}
	ctx := agent.WithParentSession(jobs.WithManager(context.Background(), jm), "parent-session")
	ctx = jobs.WithSession(ctx, "parent-session")
	ctx = agent.WithCallContext(ctx, "call-1", event.Discard, nil, false)

	raw, err := NewSpawner(runner).Execute(ctx, json.RawMessage(`{"tasks":[{"title":"a","task":"first"}],"run_in_background":true}`))
	if err != nil {
		t.Fatalf("background Execute: %v", err)
	}
	var got struct {
		Agents []backgroundResult `json:"agents"`
	}
	if err := json.Unmarshal([]byte(raw[:strings.Index(raw, "\n\n")]), &got); err != nil || len(got.Agents) != 1 {
		t.Fatalf("answer = %q: %v", raw, err)
	}
	jobID := got.Agents[0].Job
	if !strings.HasPrefix(jobID, "reasonix.subagent.job.") {
		t.Fatalf("job id = %q, want the child-job correlation prefix", jobID)
	}
	waitChildRunning(t, runner.Store, got.Agents[0].Ref)

	result, status, err := runner.Store.ReadResult(got.Agents[0].Ref, "parent-session", runner.WorkspaceRoot)
	if err != nil || status != sessionstore.SubagentRunning {
		t.Fatalf("live read failed: status=%q err=%v", status, err)
	}
	if !strings.Contains(result, "Still running") {
		t.Fatalf("live read did not identify an unfinished run: %s", result)
	}
	if !jm.Kill(jobID) {
		t.Fatalf("job %q could not be stopped", jobID)
	}
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		if !jm.HasUnfinishedForSession("parent-session") {
			meta, err := runner.Store.LoadMeta(got.Agents[0].Ref)
			if err != nil {
				t.Fatalf("LoadMeta: %v", err)
			}
			if meta.JobID != jobID {
				t.Fatalf("stored job id = %q, want %q", meta.JobID, jobID)
			}
			if meta.Status != sessionstore.SubagentCancelled {
				t.Fatalf("terminal status = %q, want cancelled", meta.Status)
			}
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("the job was still waiting on its child long after it was stopped")
}

func TestSpawnForegroundCollectsAnswerWithoutCompletionTurn(t *testing.T) {
	jm := jobs.NewManager(event.Discard)
	t.Cleanup(func() { jm.CloseWithGrace(2 * time.Second) })
	observed := make(chan jobs.CompletionEvent, 1)
	jm.SetCompletionObserver(completionRecorder{observed})
	runner := testRunner(t, &delayProvider{answer: "foreground answer"}, nil)
	ctx := spawnContext(jm, "")
	raw, err := NewSpawner(runner).Execute(ctx, json.RawMessage(`{"tasks":[{"title":"a","task":"first"}],"run_in_background":false}`))
	if err != nil {
		t.Fatalf("foreground Execute: %v", err)
	}
	var got struct {
		Agents []spawnResult `json:"agents"`
	}
	if err := json.Unmarshal([]byte(raw), &got); err != nil {
		t.Fatal(err)
	}
	if len(got.Agents) != 1 || got.Agents[0].Head != "foreground answer" || got.Agents[0].Ref == "" || got.Agents[0].Job == "" {
		t.Fatalf("foreground response = %+v", got)
	}
	select {
	case ev := <-observed:
		t.Fatalf("a synchronously collected child opened an extra turn: %+v", ev)
	default:
	}
}

func TestSpawnForegroundPromotesOnlyForUserGuidance(t *testing.T) {
	jm := jobs.NewManager(event.Discard)
	t.Cleanup(func() { jm.CloseWithGrace(2 * time.Second) })
	observed := make(chan jobs.CompletionEvent, 1)
	jm.SetCompletionObserver(completionRecorder{observed})
	release := make(chan struct{})
	runner := testRunner(t, &delayProvider{answer: "later", release: release}, nil)
	ctx := spawnContext(jm, "")
	signal := make(chan struct{})
	ctx = tool.WithUserSteerSignal(ctx, signal)
	done := make(chan string, 1)
	go func() {
		out, err := NewSpawner(runner).Execute(ctx, json.RawMessage(`{"tasks":[{"title":"a","task":"first"}],"run_in_background":false}`))
		if err != nil {
			t.Error(err)
		}
		done <- out
	}()
	close(signal)
	select {
	case out := <-done:
		var got struct {
			Background bool               `json:"background"`
			Agents     []backgroundResult `json:"agents"`
		}
		if err := json.Unmarshal([]byte(out[:strings.Index(out, "\n\n")]), &got); err != nil {
			t.Fatal(err)
		}
		if !got.Background || len(got.Agents) != 1 || got.Agents[0].Ref == "" || got.Agents[0].Job == "" {
			t.Fatalf("promoted response = %q", out)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("foreground spawn ignored genuine user guidance")
	}
	close(release)
	select {
	case <-observed:
	case <-time.After(5 * time.Second):
		t.Fatal("promoted child did not open its completion turn")
	}
}

func TestSpawnPromotesAFinishedChildWithoutAnotherCompletionTurn(t *testing.T) {
	jm := jobs.NewManager(event.Discard)
	defer jm.Close()
	observed := make(chan jobs.CompletionEvent, 1)
	jm.SetCompletionObserver(completionRecorder{observed})
	runner := testRunner(t, &delayProvider{answer: "finished at promotion"}, nil)
	ctx := spawnContext(jm, "")
	spawner := NewSpawner(runner)
	child := spawner.startChild(ctx, jm, "parent-session", spawnTask{Title: "a", Task: "first"}, 0, false)
	if child.err != nil {
		t.Fatal(child.err)
	}
	results, outcome := jm.WaitForSession(ctx, "parent-session", []string{child.job.ID}, jobs.WaitOptions{Timeout: 5 * time.Second})
	if outcome != jobs.WaitFinished {
		t.Fatalf("child did not finish: %s", outcome)
	}
	out, err := spawner.promote(ctx, jm, "parent-session", []startedChild{child}, results, spawnHeadMax)
	if err != nil {
		t.Fatal(err)
	}
	var got struct {
		Agents []backgroundResult `json:"agents"`
	}
	if err := json.Unmarshal([]byte(out[:strings.Index(out, "\n\n")]), &got); err != nil {
		t.Fatal(err)
	}
	if len(got.Agents) != 1 || got.Agents[0].Head != "finished at promotion" || got.Agents[0].Status != jobs.Done {
		t.Fatalf("promoted finished child = %q", out)
	}
	select {
	case ev := <-observed:
		t.Fatalf("the collected answer also opened a completion turn: %+v", ev)
	default:
	}
	if note := jm.DrainCompletedNoteForSession("parent-session"); note != "" {
		t.Fatalf("the collected answer also queued a completion note: %q", note)
	}
}

func TestBackgroundResumeKeepsRefAndAllocatesFreshJobs(t *testing.T) {
	jm := jobs.NewManager(event.Discard)
	defer jm.Close()
	runner := testRunner(t, &delayProvider{answer: "finished answer"}, nil)
	ctx := spawnContext(jm, "")
	spawner := NewSpawner(runner)
	child := spawner.startChild(ctx, jm, "parent-session", spawnTask{Title: "worker", Task: "work"}, 0, true)
	if child.err != nil {
		t.Fatal(child.err)
	}
	results, _ := jm.WaitForSession(ctx, "parent-session", []string{child.job.ID}, jobs.WaitOptions{Timeout: 5 * time.Second})
	if len(results) != 1 || results[0].Status != jobs.Done {
		t.Fatalf("background child = %+v", results)
	}
	messenger := NewSubagentMessageTool(runner, runner.Store, runner.WorkspaceRoot)
	jobsSeen := []string{child.job.ID}
	for range 2 {
		response, err := messenger.resume(ctx, child.handle.Ref, "continue under the same reference")
		if err != nil {
			t.Fatal(err)
		}
		parts := strings.Split(response, " as job ")
		if len(parts) != 2 {
			t.Fatalf("resume response has no job identity: %q", response)
		}
		job, _, _ := strings.Cut(parts[1], ";")
		for _, previous := range jobsSeen {
			if job == previous {
				t.Fatalf("resume reused job %q", job)
			}
		}
		jobsSeen = append(jobsSeen, job)
		results, _ := jm.WaitForSession(ctx, "parent-session", []string{job}, jobs.WaitOptions{Timeout: 5 * time.Second})
		if len(results) != 1 || results[0].Status != jobs.Done || !strings.Contains(results[0].Output, "finished answer") {
			t.Fatalf("resumed job %q = %+v", job, results)
		}
		meta, err := runner.Store.LoadMeta(child.handle.Ref)
		if err != nil {
			t.Fatal(err)
		}
		if meta.JobID != job || meta.Ref != child.handle.Ref {
			t.Fatalf("resumed identity = %+v, want same ref and job %q", meta, job)
		}
	}
}

func TestUninvokedJobReleasesSubagentLockAndGoroutine(t *testing.T) {
	jm := jobs.NewManager(event.Discard)
	jm.Close()
	runner := testRunner(t, &delayProvider{answer: "never runs"}, nil)
	ctx := spawnContext(jm, "parent-session")
	handle, err := runner.Start(ctx, RunSpec{Title: "uninvoked", Task: "work", Kind: "task", Name: "uninvoked"})
	if err != nil {
		t.Fatalf("start: %v", err)
	}
	startJobForHandle(jm, "parent-session", "uninvoked", handle, true)
	select {
	case <-handle.Done:
	case <-time.After(2 * time.Second):
		t.Fatal("uninvoked background handle leaked its goroutine")
	}
	if runner.Store.held(handle.Ref) {
		t.Fatalf("uninvoked job left per-ref lock held for %q", handle.Ref)
	}
}

func TestPromoteChildFinishedAfterWaitPreservesAnswerAndEvidence(t *testing.T) {
	jm := jobs.NewManager(event.Discard)
	defer jm.Close()
	runner := testRunner(t, &delayProvider{answer: "boundary answer"}, nil)
	ledger := evidence.NewLedger()
	ctx := evidence.WithLedger(spawnContext(jm, "parent-session"), ledger)
	spawner := NewSpawner(runner)
	child := spawner.startChild(ctx, jm, "parent-session", spawnTask{Title: "boundary", Task: "work"}, 0, false)
	if child.err != nil {
		t.Fatal(child.err)
	}
	res, _ := jm.WaitForSession(ctx, "parent-session", []string{child.job.ID}, jobs.WaitOptions{Timeout: 5 * time.Second})
	if len(res) != 1 || res[0].Status != jobs.Done {
		t.Fatalf("child job = %+v, want done", res)
	}
	// Simulate stale WaitForSessionSignal snapshot where the child was still Running.
	stale := []jobs.Result{{ID: child.job.ID, Status: jobs.Running}}
	raw, err := spawner.promote(ctx, jm, "parent-session", []startedChild{child}, stale, 1000)
	if err != nil {
		t.Fatalf("promote: %v", err)
	}
	jsonPart, _, _ := strings.Cut(raw, "\n\n")
	var got struct {
		Agents []backgroundResult `json:"agents"`
	}
	if err := json.Unmarshal([]byte(jsonPart), &got); err != nil {
		t.Fatalf("decode promoted payload: %v", err)
	}
	if len(got.Agents) != 1 || got.Agents[0].Error != "" || got.Agents[0].Status != jobs.Done || got.Agents[0].Head != "boundary answer" {
		t.Fatalf("promoted boundary child = %+v, want clean done answer with no error", got.Agents)
	}
}

type delayProvider struct {
	answer  string
	release chan struct{}
}

func (p *delayProvider) Name() string { return "delay" }

func (p *delayProvider) Stream(ctx context.Context, _ provider.Request) (<-chan provider.Chunk, error) {
	if p.release != nil {
		select {
		case <-p.release:
		case <-ctx.Done():
		}
	}
	ch := make(chan provider.Chunk, 2)
	ch <- provider.Chunk{Type: provider.ChunkText, Text: p.answer}
	ch <- provider.Chunk{Type: provider.ChunkDone}
	close(ch)
	return ch, nil
}

func testRunner(t *testing.T, prov provider.Provider, store *SubagentStore) *Runner {
	registry := tool.NewRegistry()
	registry.Add(fakeTool{name: "read_file", readOnly: true})
	if store == nil {
		store = NewSubagentStore(testenv.TempDir(t))
	}
	return &Runner{RunnerOptions{Registry: registry, MaxDepth: 2, Provider: prov, Store: store, SystemPrompt: "sys",
		RunOptions: func(context.Context, int, *provider.Pricing, int, int) agent.Options { return agent.Options{} },
	}}
}

func spawnContext(jm *jobs.Manager, parent string) context.Context {
	if parent == "" {
		parent = "parent-session"
	}
	ctx := agent.WithParentSession(jobs.WithManager(context.Background(), jm), parent)
	ctx = jobs.WithSession(ctx, parent)
	return agent.WithCallContext(ctx, "call-1", event.Discard, nil, false)
}

type completionRecorder struct{ sent chan jobs.CompletionEvent }

func (r completionRecorder) OnJobCompletion(_ context.Context, ev jobs.CompletionEvent) error {
	r.sent <- ev
	return nil
}

func waitChildRunning(t *testing.T, store *SubagentStore, ref string) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for {
		meta, err := store.LoadMeta(ref)
		if err == nil && meta.Status == sessionstore.SubagentRunning {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("child did not enter running state: meta=%+v err=%v", meta, err)
		}
		time.Sleep(10 * time.Millisecond)
	}
}
