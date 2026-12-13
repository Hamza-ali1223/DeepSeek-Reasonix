package delegation

import (
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/contract/tool"
	"reasonix/internal/runtime/agent"
	"reasonix/internal/state/sessionstore"
	"reasonix/internal/tools/jobs"
)

type messagingProvider struct {
	mu       sync.Mutex
	requests []provider.Request
	step     func(context.Context, int, provider.Request) []provider.Chunk
}

func (*messagingProvider) Name() string { return "messaging" }

func (p *messagingProvider) Stream(ctx context.Context, req provider.Request) (<-chan provider.Chunk, error) {
	p.mu.Lock()
	p.requests = append(p.requests, req)
	round := len(p.requests)
	p.mu.Unlock()
	ch := make(chan provider.Chunk, 2)
	go func() {
		defer close(ch)
		for _, chunk := range p.step(ctx, round, req) {
			select {
			case ch <- chunk:
			case <-ctx.Done():
				return
			}
		}
	}()
	return ch, nil
}

func messagingText(text string) []provider.Chunk {
	return []provider.Chunk{{Type: provider.ChunkText, Text: text}, {Type: provider.ChunkDone}}
}

func messagingCall(id, name, args string) []provider.Chunk {
	return []provider.Chunk{
		{Type: provider.ChunkToolCall, ToolCall: &provider.ToolCall{ID: id, Name: name, Arguments: args}},
		{Type: provider.ChunkDone},
	}
}

func TestParentAndChildMessagesStayHostAuthored(t *testing.T) {
	runner := testRunner(t, nil, nil)
	jm := jobs.NewManager(event.Discard)
	defer jm.Close()
	store := runner.Store
	running := make(chan provider.Request, 1)
	sentGuidance := make(chan struct{})
	guided := make(chan struct{})
	var guidanceOnce sync.Once
	runner.Provider = &messagingProvider{step: func(stepCtx context.Context, round int, req provider.Request) []provider.Chunk {
		if round == 1 {
			select {
			case running <- req:
			default:
			}
			select {
			case <-sentGuidance:
			case <-stepCtx.Done():
				return nil
			}
			// The tool call is outstanding while the parent speaks to the child.
			return []provider.Chunk{{Type: provider.ChunkToolCall, ToolCall: &provider.ToolCall{
				ID: "report", Name: "message_parent", Arguments: `{"text":"The first finding is ready."}`,
			}}, {Type: provider.ChunkDone}}
		}
		last := req.Messages[len(req.Messages)-1]
		if strings.HasPrefix(last.Content, sessionstore.HostNoticePrefix) && strings.Contains(last.Content, "Please return the corrected answer.") {
			guidanceOnce.Do(func() { close(guided) })
			return messagingText("corrected")
		}
		return messagingText("unanswered")
	}}
	registry := tool.NewRegistry()
	registry.Add(NewSpawner(runner))
	registry.Add(NewSubagentMessageTool(runner, store, runner.WorkspaceRoot))
	var parentGuidance provider.Message
	var parentMu sync.Mutex
	parent := agent.New(&messagingProvider{step: func(_ context.Context, round int, req provider.Request) []provider.Chunk {
		parentMu.Lock()
		if round >= 2 {
			for _, m := range req.Messages {
				if strings.Contains(m.Content, "The first finding is ready.") {
					parentGuidance = m
				}
			}
		}
		parentMu.Unlock()
		if round == 1 {
			return messagingCall("spawn", "spawn_agents", `{"tasks":[{"title":"report","task":"report and wait for guidance"}],"run_in_background":false}`)
		}
		return messagingText("parent finished")
	}}, registry, sessionstore.NewSession(""), agent.Options{Jobs: jm}, event.Discard)
	ctx := agent.WithParentSession(jobs.WithSession(context.Background(), "parent-session"), "parent-session")
	done := make(chan error, 1)
	go func() { done <- parent.Run(ctx, "delegate") }()

	select {
	case <-running:
	case <-time.After(5 * time.Second):
		t.Fatal("the child did not start its report")
	}
	runs, err := store.LiveRuns("parent-session", runner.WorkspaceRoot)
	if err != nil || len(runs) != 1 {
		t.Fatalf("live child = %+v, %v", runs, err)
	}
	ref := runs[0].Ref
	args, err := json.Marshal(map[string]string{"ref": ref, "text": "Please return the corrected answer."})
	if err != nil {
		t.Fatal(err)
	}
	messenger := NewSubagentMessageTool(runner, store, runner.WorkspaceRoot)
	for deadline := time.Now().Add(5 * time.Second); ; {
		answer, steerErr := messenger.Execute(ctx, args)
		if steerErr == nil {
			if !strings.Contains(answer, "Guidance delivered") {
				t.Fatalf("steering response = %q", answer)
			}
			close(sentGuidance)
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("the child did not accept parent guidance: %v", steerErr)
		}
		time.Sleep(10 * time.Millisecond)
	}
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("parent run: %v", err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("the exchange did not finish")
	}
	select {
	case <-guided:
	default:
		t.Fatal("the child's next request did not carry the parent's guidance")
	}
	parentMu.Lock()
	gotParentGuidance := parentGuidance
	parentMu.Unlock()
	if gotParentGuidance.Role != provider.RoleUser || !strings.HasPrefix(gotParentGuidance.Content, sessionstore.HostNoticePrefix) ||
		!strings.Contains(gotParentGuidance.Content, "The first finding is ready.") {
		t.Fatalf("parent guidance = %+v, want host-authored child findings", gotParentGuidance)
	}
	sess, err := sessionstore.LoadSession(store.sessionPath(ref))
	if err != nil {
		t.Fatal(err)
	}
	var childGuidance provider.Message
	for _, m := range sess.Snapshot() {
		if strings.Contains(m.Content, "Please return the corrected answer.") {
			childGuidance = m
		}
	}
	if childGuidance.Role != provider.RoleUser || !childGuidance.HostAuthored ||
		!strings.HasPrefix(childGuidance.Content, sessionstore.HostNoticePrefix) ||
		!strings.Contains(childGuidance.Content, parentGuidancePrefix) {
		t.Fatalf("child guidance = %+v, want host-authored parent direction", childGuidance)
	}
}

func TestResumeKeepsTranscriptScopeAndOwnership(t *testing.T) {
	mock := &messagingProvider{step: func(_ context.Context, round int, req provider.Request) []provider.Chunk {
		if round == 1 {
			for _, schema := range req.Tools {
				if schema.Name != "read_file" && schema.Name != "message_parent" {
					t.Errorf("first tools include unexpected %q", schema.Name)
				}
			}
			return messagingText("first answer")
		}
		if len(req.Messages) != 4 || req.Messages[0].Role != provider.RoleSystem || req.Messages[1].Content == "" {
			t.Errorf("resumed messages = %+v, want the original exchange and one follow-up", req.Messages)
		}
		last := req.Messages[len(req.Messages)-1]
		if !strings.HasPrefix(last.Content, sessionstore.HostNoticePrefix) || !strings.Contains(last.Content, "continue the task") {
			t.Errorf("resumed request = %+v, want host guidance", last)
		}
		for _, schema := range req.Tools {
			if schema.Name != "read_file" && schema.Name != "message_parent" {
				t.Errorf("resume widened tools to %q", schema.Name)
			}
		}
		return messagingText("resumed answer")
	}}
	runner := testRunner(t, mock, nil)
	ctx := spawnContext(jobs.NewManager(event.Discard), "parent-session")
	jm, _ := jobs.FromContext(ctx)
	defer jm.Close()
	out, err := runner.Run(ctx, RunSpec{Title: "original", Task: "start", Tools: []string{"read_file"}, Model: "reference/model", Effort: "high", ParentMessages: true})
	if err != nil {
		t.Fatalf("first run: %v", err)
	}
	before, err := sessionstore.LoadSession(runner.Store.sessionPath(out.Ref))
	if err != nil {
		t.Fatal(err)
	}
	beforeMessages := before.Snapshot()
	messenger := NewSubagentMessageTool(runner, runner.Store, runner.WorkspaceRoot)
	args, _ := json.Marshal(map[string]string{"ref": out.Ref, "text": "continue the task"})
	if _, err := messenger.Execute(agent.WithParentSession(ctx, "another-session"), args); err == nil || !strings.Contains(err.Error(), "subagent.not_owned") {
		t.Fatalf("another session resumed the child: %v", err)
	}
	if running := jm.RunningForSession("another-session"); len(running) != 0 {
		t.Fatalf("refused resume launched jobs: %+v", running)
	}
	response, err := messenger.Execute(ctx, args)
	if err != nil || !strings.Contains(response, "Resumed sub-agent "+out.Ref) {
		t.Fatalf("resume = %q, %v", response, err)
	}
	waitDeadline(t, func() bool { return !jm.HasUnfinishedForSession("parent-session") }, "resumed job did not finish")
	meta, err := runner.Store.LoadMeta(out.Ref)
	if err != nil {
		t.Fatal(err)
	}
	if meta.Kind != "task" || meta.Name != "original" || meta.Model != "reference/model" || meta.Effort != "high" || meta.Status != sessionstore.SubagentCompleted {
		t.Fatalf("resumed metadata = %+v", meta)
	}
	for _, name := range meta.ToolScope {
		if name != "read_file" && name != "message_parent" {
			t.Errorf("stored scope widened to %q", name)
		}
	}
	after, err := sessionstore.LoadSession(runner.Store.sessionPath(out.Ref))
	if err != nil {
		t.Fatal(err)
	}
	messages := after.Snapshot()
	if len(messages) != len(beforeMessages)+2 {
		t.Fatalf("resumed transcript has %d messages, want %d", len(messages), len(beforeMessages)+2)
	}
	for i := range beforeMessages {
		if messages[i].Role != beforeMessages[i].Role || messages[i].Content != beforeMessages[i].Content || messages[i].RawContent != beforeMessages[i].RawContent {
			t.Fatalf("original message %d changed: got %+v want %+v", i, messages[i], beforeMessages[i])
		}
	}
	guidance := messages[len(beforeMessages)]
	if guidance.Role != provider.RoleUser || !guidance.HostAuthored || !strings.HasPrefix(guidance.Content, sessionstore.HostNoticePrefix) {
		t.Fatalf("appended guidance = %+v, want one host-authored message", guidance)
	}
}

func TestResumeWritableTaskInPlanModeExcludesWriters(t *testing.T) {
	seen := make(chan provider.Request, 1)
	runner := testRunner(t, &messagingProvider{step: func(_ context.Context, round int, req provider.Request) []provider.Chunk {
		if round == 2 {
			seen <- req
		}
		return messagingText("answer")
	}}, nil)
	ctx := spawnContext(jobs.NewManager(event.Discard), "parent-session")
	jm, _ := jobs.FromContext(ctx)
	defer jm.Close()
	out, err := runner.Run(ctx, RunSpec{Title: "writer", Task: "start", ParentMessages: true})
	if err != nil {
		t.Fatal(err)
	}
	planCtx := agent.WithToolCallContext(ctx, "resume-plan", event.Discard, nil, true)
	args, _ := json.Marshal(map[string]string{"ref": out.Ref, "text": "review only"})
	if _, err := NewSubagentMessageTool(runner, runner.Store, runner.WorkspaceRoot).Execute(planCtx, args); err != nil {
		t.Fatalf("plan resume: %v", err)
	}
	select {
	case req := <-seen:
		for _, schema := range req.Tools {
			if schema.Name == "write_file" || schema.Name == "bash" {
				t.Fatalf("plan resume exposed %q", schema.Name)
			}
		}
	case <-time.After(5 * time.Second):
		t.Fatal("plan resume did not reach its provider")
	}
	waitDeadline(t, func() bool { return !jm.HasUnfinishedForSession("parent-session") }, "plan resume did not finish")
	meta, err := runner.Store.LoadMeta(out.Ref)
	if err != nil || meta.ReadOnly == nil || !*meta.ReadOnly {
		t.Fatalf("plan resume ceiling = %+v, %v", meta.ReadOnly, err)
	}
}

func TestSkillResumeDoesNotAddParentMessaging(t *testing.T) {
	runner := testRunner(t, &messagingProvider{step: func(_ context.Context, _ int, _ provider.Request) []provider.Chunk {
		return messagingText("answer")
	}}, nil)
	ctx := spawnContext(jobs.NewManager(event.Discard), "parent-session")
	jm, _ := jobs.FromContext(ctx)
	defer jm.Close()
	out, err := runner.Run(ctx, RunSpec{Kind: "skill", Name: "review", Task: "start", Tools: []string{"read_file"}})
	if err != nil {
		t.Fatal(err)
	}
	args, _ := json.Marshal(map[string]string{"ref": out.Ref, "text": "follow up"})
	if _, err := NewSubagentMessageTool(runner, runner.Store, runner.WorkspaceRoot).Execute(ctx, args); err != nil {
		t.Fatal(err)
	}
	waitDeadline(t, func() bool { return !jm.HasUnfinishedForSession("parent-session") }, "skill resume did not finish")
	meta, err := runner.Store.LoadMeta(out.Ref)
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range meta.ToolScope {
		if name == "message_parent" {
			t.Fatalf("skill tool scope = %v, want no parent messaging", meta.ToolScope)
		}
	}
	mock := runner.Provider.(*messagingProvider)
	mock.mu.Lock()
	defer mock.mu.Unlock()
	for _, schema := range mock.requests[len(mock.requests)-1].Tools {
		if schema.Name == "message_parent" {
			t.Fatal("skill resume exposed message_parent")
		}
	}
}

type closedSteerer struct{}

func (closedSteerer) Steer(string) bool           { return false }
func (closedSteerer) SteerHostNotice(string) bool { return false }

func TestDescendantSessionCannotSteerLiveChild(t *testing.T) {
	store := NewSubagentStore(filepath.Join(testenv.TempDir(t), "subagents"))
	sessionsDir := filepath.Dir(store.dir)
	if err := sessionstore.SaveBranchMeta(filepath.Join(sessionsDir, "parent-a.jsonl"), sessionstore.BranchMeta{ID: "parent-a"}); err != nil {
		t.Fatal(err)
	}
	if err := sessionstore.SaveBranchMeta(filepath.Join(sessionsDir, "branch-b.jsonl"), sessionstore.BranchMeta{ID: "branch-b", ParentID: "parent-a"}); err != nil {
		t.Fatal(err)
	}
	run, err := store.PrepareFresh(SubagentSpec{
		Kind: "task", Name: "worker", WorkspaceRoot: "/ws",
		ParentSession: "parent-a", ExecutionID: "exec-1",
	})
	if err != nil {
		t.Fatal(err)
	}
	defer run.Release()
	if err := store.MarkRunning(run); err != nil {
		t.Fatal(err)
	}
	store.attachSteerer(run.Ref, closedSteerer{})
	if _, _, err := store.ReadResult(run.Ref, "branch-b", "/ws"); err != nil {
		t.Fatalf("descendant read failed: %v", err)
	}
	if err := store.Steer(run.Ref, "branch-b", "/ws", "hijack"); !errors.Is(err, ErrSubagentNotOwned) {
		t.Fatalf("descendant steer = %v, want ErrSubagentNotOwned", err)
	}
}

func TestFailedSteerRefundsRateLimitAndClassifiesSettling(t *testing.T) {
	store := NewSubagentStore(filepath.Join(testenv.TempDir(t), "subagents"))
	now := time.Date(2026, 12, 13, 12, 0, 0, 0, time.UTC)
	store.steerNow = func() time.Time { return now }
	run, err := store.PrepareFresh(SubagentSpec{
		Kind: "task", Name: "worker", WorkspaceRoot: "/ws",
		ParentSession: "parent-a", ExecutionID: "exec-1",
	})
	if err != nil {
		t.Fatal(err)
	}
	defer run.Release()
	if err := store.MarkRunning(run); err != nil {
		t.Fatal(err)
	}
	store.attachSteerer(run.Ref, closedSteerer{})
	if err := store.Steer(run.Ref, "parent-a", "/ws", "hello"); !errors.Is(err, ErrSubagentNotRunning) {
		t.Fatalf("steer with closed steerer = %v, want ErrSubagentNotRunning", err)
	}
	store.mu.Lock()
	remaining := len(store.steerSent[run.Ref])
	store.mu.Unlock()
	if remaining != 0 {
		t.Fatalf("steer rate-limit slots after failed admission = %d, want 0 (refunded)", remaining)
	}
	messenger := NewSubagentMessageTool(&Runner{RunnerOptions: RunnerOptions{Store: store, WorkspaceRoot: "/ws"}}, store, "/ws")
	args, _ := json.Marshal(map[string]string{"ref": run.Ref, "text": "hello"})
	ctx := agent.WithParentSession(context.Background(), "parent-a")
	if _, err := messenger.Execute(ctx, args); err == nil || !errors.Is(err, ErrSubagentSettling) {
		t.Fatalf("execute on settling child = %v, want ErrSubagentSettling", err)
	}
}

func waitDeadline(t *testing.T, ready func() bool, message string) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for !ready() {
		if time.Now().After(deadline) {
			t.Fatal(message)
		}
		time.Sleep(10 * time.Millisecond)
	}
}
