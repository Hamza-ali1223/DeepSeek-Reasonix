package delegation

import (
	"context"
	"sync"
	"testing"
	"time"

	"reasonix/internal/contract/event"
)

func TestChildProgressReportsActivityNotHeartbeats(t *testing.T) {
	var mu sync.Mutex
	var beats []int
	p := newProgressTracker(event.Discard, "child", "parent", &event.Profile{Name: "child"})
	p.note = func(steps int) {
		mu.Lock()
		beats = append(beats, steps)
		mu.Unlock()
	}
	stop := make(chan struct{})
	done := make(chan struct{})
	go func() {
		defer close(done)
		p.heartbeat(context.Background(), stop, 5*time.Millisecond)
	}()
	time.Sleep(30 * time.Millisecond)
	mu.Lock()
	idle := len(beats)
	mu.Unlock()
	if idle != 0 {
		t.Fatalf("an idle child reported %d heartbeats, want none", idle)
	}
	p.track(event.Event{Kind: event.Reasoning, Text: "working"})
	p.track(event.Event{Kind: event.ToolDispatch, Tool: event.Tool{ID: "read", Name: "read_file"}})
	deadline := time.Now().Add(time.Second)
	for {
		mu.Lock()
		got := append([]int(nil), beats...)
		mu.Unlock()
		total := 0
		for _, s := range got {
			total += s
		}
		if total > 0 {
			if total != 1 || len(got) > 2 || got[len(got)-1] != 1 {
				t.Fatalf("child activity reported steps %v, want one tool round", got)
			}
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("a tool round never reached the job's liveness report")
		}
		time.Sleep(5 * time.Millisecond)
	}
	time.Sleep(20 * time.Millisecond)
	close(stop)
	<-done
	mu.Lock()
	defer mu.Unlock()
	total := 0
	for _, s := range beats {
		total += s
	}
	if total != 1 || len(beats) > 2 || beats[len(beats)-1] != 1 {
		t.Fatalf("the child's activity = %v, want one actual tool round", beats)
	}
}

func TestChildProgressTerminalIsSingleAndBounded(t *testing.T) {
	var seen []event.Event
	sink := event.FuncSink(func(e event.Event) { seen = append(seen, e) })
	p := newProgressTracker(sink, "child", "parent", &event.Profile{Name: "child"})
	p.track(event.Event{Kind: event.Text, Text: "x"})
	p.finish(false, nil)
	p.finish(true, context.Canceled)
	var terminal int
	for _, ev := range seen {
		if ev.Tool.Name == event.SubagentProgressStatusName && ev.Tool.Output == phaseCompleted {
			terminal++
		}
		if ev.Tool.Name == event.SubagentProgressTextName && len(ev.Tool.Output) > progressTailBytes {
			t.Fatalf("preview has %d bytes, exceeds %d", len(ev.Tool.Output), progressTailBytes)
		}
	}
	if terminal != 1 {
		t.Fatalf("completed terminal = %d, want one", terminal)
	}
}

func TestProgressNamespacesSiblingsIndependently(t *testing.T) {
	var seen []event.Event
	sink := event.FuncSink(func(e event.Event) { seen = append(seen, e) })
	p := newProgressTracker(sink, "spawn/0", "spawn", &event.Profile{Name: "one", Model: "m"})
	newChildSink(sink, p).Emit(event.Event{Kind: event.ToolDispatch, Tool: event.Tool{ID: "local", Name: "read_file"}})
	if len(seen) != 2 || seen[1].Tool.ParentID != "spawn" || seen[1].Tool.ID != "spawn/0/local" || seen[1].Source != event.UsageSourceSubagent {
		t.Fatalf("namespaced child tool events = %+v", seen)
	}
}
