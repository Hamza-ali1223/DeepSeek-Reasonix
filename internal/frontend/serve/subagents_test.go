package serve

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/runtime/delegation"
	"reasonix/internal/session/control"
	"reasonix/internal/state/sessionstore"
)

type subagentSource struct {
	control.SessionAPI
	mu           sync.Mutex
	runs         []delegation.RunInfo
	page         delegation.RunTranscript
	pages        []delegation.RunTranscript
	err          error
	steerErr     error
	subscribeErr error
	wake         chan struct{}
	deltas       chan event.Event
	inFlight     []event.Event
	gotRef       string
	gotFrom      int
	gotMax       int
	gotSteerRef  string
	gotSteerText string
}

func (c *subagentSource) SubagentRuns() ([]delegation.RunInfo, error) { return c.runs, c.err }

func (c *subagentSource) SubagentTranscript(ref string, after, limit int) (delegation.RunTranscript, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.gotRef, c.gotFrom, c.gotMax = ref, after, limit
	if len(c.pages) > 0 {
		for _, p := range c.pages {
			if p.After == after {
				return p, c.err
			}
		}
		return c.pages[len(c.pages)-1], c.err
	}
	return c.page, c.err
}

func (c *subagentSource) SubagentSteer(ref, text string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.gotSteerRef, c.gotSteerText = ref, text
	return c.steerErr
}

func (c *subagentSource) SubscribeSubagentTranscript(ref string) (delegation.TranscriptSubscription, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.gotRef = ref
	if c.subscribeErr != nil {
		return delegation.TranscriptSubscription{Cancel: func() {}}, c.subscribeErr
	}
	if c.wake != nil {
		return delegation.TranscriptSubscription{Wake: c.wake, Deltas: c.deltas, InFlight: c.inFlight, Cancel: func() {}}, nil
	}
	ch := make(chan struct{})
	close(ch)
	return delegation.TranscriptSubscription{Wake: ch, Cancel: func() {}}, nil
}

func subagentMux(src *subagentSource) *http.ServeMux {
	mux := http.NewServeMux()
	(&Server{ctrl: src}).registerSubagentRoutes(mux)
	return mux
}

func get(mux *http.ServeMux, target string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, target, nil))
	return rec
}

func TestSubagentRunsAreListedWithTheirState(t *testing.T) {
	started := time.UnixMilli(1_760_000_000_000)
	src := &subagentSource{runs: []delegation.RunInfo{{Ref: "sa_1", Name: "audit", Kind: "task", Model: "deepseek/pro", State: delegation.RunRunning, StartedAt: started, UpdatedAt: started, ParentToolCallID: "call_9", JobID: "reasonix.subagent.job.af12"}}}
	rec := get(subagentMux(src), "/subagents")
	var got []subagentRunView
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil || rec.Code != 200 {
		t.Fatalf("status %d body %s err %v", rec.Code, rec.Body.String(), err)
	}
	if len(got) != 1 || got[0].Ref != "sa_1" || got[0].State != "running" || got[0].Model != "deepseek/pro" || got[0].StartedAt != 1_760_000_000_000 || got[0].ParentCall != "call_9" || got[0].JobID != "reasonix.subagent.job.af12" {
		t.Fatalf("runs = %+v", got)
	}
	if rec := get(subagentMux(&subagentSource{}), "/subagents"); rec.Body.String() != "[]\n" {
		t.Fatalf("no runs must be an empty list, got %q", rec.Body.String())
	}
}

func TestSubagentTranscriptKeepsIndicesDropsTheSystemPromptAndMasksCredentials(t *testing.T) {
	src := &subagentSource{page: delegation.RunTranscript{
		Info:     delegation.RunInfo{Ref: "sa_1", State: delegation.RunRunning},
		After:    4,
		Next:     7,
		Total:    7,
		Live:     true,
		Messages: []provider.Message{{Role: provider.RoleSystem, Content: "persona"}, {Role: provider.RoleUser, Content: "task"}, {Role: provider.RoleAssistant, Content: "key is sk-abcdefghijklmnop1234"}},
	}}
	rec := get(subagentMux(src), "/subagents/sa_1/transcript?after=4&limit=3")
	var got subagentTranscriptView
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil || rec.Code != 200 {
		t.Fatalf("status %d body %s err %v", rec.Code, rec.Body.String(), err)
	}
	if src.gotRef != "sa_1" || src.gotFrom != 4 || src.gotMax != 3 {
		t.Fatalf("asked for %q from %d max %d", src.gotRef, src.gotFrom, src.gotMax)
	}
	if len(got.Messages) != 2 || got.Messages[0].Role != "user" || got.Messages[0].MsgIndex != 5 || got.Messages[1].MsgIndex != 6 {
		t.Fatalf("messages = %+v, want the user and assistant rows at their real indices 5 and 6", got.Messages)
	}
	if got.Messages[1].Content == "key is sk-abcdefghijklmnop1234" {
		t.Fatal("a credential left the host in a sub-agent transcript")
	}
	if !got.Live || got.Next != 7 || got.Total != 7 || got.After != 4 || got.Run.State != "running" {
		t.Fatalf("page = %+v", got)
	}
}

func TestSubagentRefusalsKeepTheirIdentity(t *testing.T) {
	for _, tc := range []struct {
		err    error
		status int
		code   string
	}{
		{delegation.ErrSubagentNotFound, http.StatusNotFound, "subagent.not_found"},
		{delegation.ErrSubagentNotOwned, http.StatusForbidden, "subagent.not_owned"},
		{errors.New("disk on fire"), http.StatusInternalServerError, "subagent.read_failed"},
	} {
		rec := get(subagentMux(&subagentSource{err: tc.err}), "/subagents/sa_1/transcript")
		var reason Reason
		_ = json.Unmarshal(rec.Body.Bytes(), &reason)
		if rec.Code != tc.status || reason.Code != tc.code {
			t.Fatalf("%v: status %d code %q, want %d %s", tc.err, rec.Code, reason.Code, tc.status, tc.code)
		}
	}
}

func TestSubagentTranscriptPageIsBounded(t *testing.T) {
	src := &subagentSource{}
	get(subagentMux(src), "/subagents/sa_1/transcript?limit=99999999")
	if src.gotMax != subagentPageMax {
		t.Fatalf("limit reached the store as %d, want the named ceiling %d", src.gotMax, subagentPageMax)
	}
	get(subagentMux(src), "/subagents/sa_1/transcript?after=-5&limit=junk")
	if src.gotFrom != 0 || src.gotMax != 0 {
		t.Fatalf("a negative offset and a junk limit reached the store as %d / %d, want 0 / 0 (the store's own default page)", src.gotFrom, src.gotMax)
	}
}

func TestSubagentSteerDeliversMapsRefusalsAndUnwrapsParentGuidance(t *testing.T) {
	src := &subagentSource{}
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/subagents/sa_1/steer", strings.NewReader(`{"text":"check v2/ instead"}`))
	subagentMux(src).ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || src.gotSteerRef != "sa_1" || src.gotSteerText != "check v2/ instead" {
		t.Fatalf("steer status=%d ref=%q text=%q body=%s", rec.Code, src.gotSteerRef, src.gotSteerText, rec.Body.String())
	}

	for _, tc := range []struct {
		err    error
		status int
		code   string
	}{
		{delegation.ErrSteerEmpty, http.StatusBadRequest, "subagent.steer_empty"},
		{delegation.ErrSteerTooLarge, http.StatusRequestEntityTooLarge, "subagent.steer_too_large"},
		{delegation.ErrSteerRateLimited, http.StatusTooManyRequests, "subagent.steer_rate_limited"},
		{delegation.ErrSubagentNotRunning, http.StatusConflict, "subagent.not_running"},
		{delegation.ErrSubagentSettling, http.StatusConflict, "subagent.settling"},
		{delegation.ErrSubagentNotFound, http.StatusNotFound, "subagent.not_found"},
		{delegation.ErrSubagentNotOwned, http.StatusForbidden, "subagent.not_owned"},
		{errors.New("boom"), http.StatusInternalServerError, "subagent.steer_failed"},
	} {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/subagents/sa_1/steer", strings.NewReader(`{"text":"hi"}`))
		subagentMux(&subagentSource{steerErr: tc.err}).ServeHTTP(rec, req)
		var reason Reason
		_ = json.Unmarshal(rec.Body.Bytes(), &reason)
		if rec.Code != tc.status || reason.Code != tc.code {
			t.Fatalf("%v: status %d code %q, want %d %s", tc.err, rec.Code, reason.Code, tc.status, tc.code)
		}
	}

	// Parent guidance steer messages must be visible (HostAuthored=false), while
	// unrelated host notices stay hidden (HostAuthored=true).
	view := formatSubagentTranscript(delegation.RunTranscript{
		Info:  delegation.RunInfo{Ref: "sa_1", State: delegation.RunRunning},
		After: 0, Next: 2, Total: 2, Live: true,
		Messages: []provider.Message{
			{Role: provider.RoleUser, Content: sessionstore.MidTurnSteerMessage("From the parent session that delegated this task:\ncheck v2/", true), HostAuthored: true},
			{Role: provider.RoleUser, Content: sessionstore.MidTurnSteerMessage("internal repair prompt", true), HostAuthored: true},
		},
	})
	if len(view.Messages) != 2 {
		t.Fatalf("messages = %+v", view.Messages)
	}
	if view.Messages[0].HostAuthored || !view.Messages[0].Steer || view.Messages[0].Content != "check v2/" {
		t.Fatalf("parent guidance row = %+v, want visible steer text without framing", view.Messages[0])
	}
	if !view.Messages[1].HostAuthored {
		t.Fatalf("non-guidance host notice = %+v, want HostAuthored=true", view.Messages[1])
	}
}

func TestSubagentTranscriptStreamRefusesBeforeHeadersAndStreamsDeltas(t *testing.T) {
	// Ownership failure returns JSON 403, not 200 text/event-stream.
	denied := get(subagentMux(&subagentSource{subscribeErr: delegation.ErrSubagentNotOwned}), "/subagents/sa_1/transcript/stream")
	if denied.Code != http.StatusForbidden || strings.Contains(denied.Header().Get("Content-Type"), "text/event-stream") {
		t.Fatalf("denied status=%d ct=%q body=%s", denied.Code, denied.Header().Get("Content-Type"), denied.Body.String())
	}

	wake := make(chan struct{}, 2)
	deltas := make(chan event.Event, 2)
	src := &subagentSource{
		wake:     wake,
		deltas:   deltas,
		inFlight: []event.Event{{Kind: event.Reasoning, Text: "key is sk-abcdefghijklmnop1234"}},
		pages: []delegation.RunTranscript{
			{Info: delegation.RunInfo{Ref: "sa_1", State: delegation.RunRunning}, After: 1, Next: 2, Total: 2, Live: true, Messages: []provider.Message{{Role: provider.RoleAssistant, Content: "step 1"}}},
			{Info: delegation.RunInfo{Ref: "sa_1", State: delegation.RunCompleted}, After: 2, Next: 3, Total: 3, Live: false, Messages: []provider.Message{{Role: provider.RoleAssistant, Content: "step 2"}}},
		},
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	req := httptest.NewRequest(http.MethodGet, "/subagents/sa_1/transcript/stream?after=0", nil).WithContext(ctx)
	req.Header.Set("Last-Event-ID", "1")
	rec := httptest.NewRecorder()
	done := make(chan struct{})
	go func() {
		defer close(done)
		subagentMux(src).ServeHTTP(rec, req)
	}()
	wake <- struct{}{}
	<-done

	body := rec.Body.String()
	if rec.Code != http.StatusOK || !strings.Contains(rec.Header().Get("Content-Type"), "text/event-stream") {
		t.Fatalf("stream status=%d ct=%q body=%s", rec.Code, rec.Header().Get("Content-Type"), body)
	}
	if !strings.Contains(body, "id: 2\n") || !strings.Contains(body, `"step 1"`) || !strings.Contains(body, "id: 3\n") || !strings.Contains(body, `"step 2"`) {
		t.Fatalf("unexpected SSE payload:\n%s", body)
	}
	if !strings.Contains(body, "event: delta\ndata: ") {
		t.Fatalf("missing event: delta frame:\n%s", body)
	}
	if strings.Contains(body, "sk-abcdefghijklmnop1234") {
		t.Fatalf("live delta leaked raw credential:\n%s", body)
	}
	for block := range strings.SplitSeq(body, "\n\n") {
		if strings.Contains(block, "event: delta") && strings.Contains(block, "\nid:") || strings.HasPrefix(block, "id:") && strings.Contains(block, "event: delta") {
			t.Fatalf("delta frame must omit id: line:\n%s", block)
		}
	}
}
