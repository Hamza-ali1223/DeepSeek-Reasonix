package serve

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"reasonix/internal/base/secrets"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/eventwire"
	"reasonix/internal/contract/provider"
	"reasonix/internal/runtime/delegation"
)

const (
	// subagentPageMax bounds the messages one transcript read returns.
	subagentPageMax = 2000
	// subagentSteerBodyMax bounds one steer HTTP body above the store's 16 KiB text ceiling.
	subagentSteerBodyMax = 32 << 10
)

func (s *Server) registerSubagentRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /subagents", s.subagentRuns)
	mux.HandleFunc("GET /subagents/{ref}/transcript", s.subagentTranscript)
	mux.HandleFunc("GET /subagents/{ref}/transcript/stream", s.subagentTranscriptStream)
	mux.HandleFunc("POST /subagents/{ref}/steer", s.subagentSteer)
}

type subagentRunView struct {
	Ref    string `json:"ref"`
	Name   string `json:"name"`
	Kind   string `json:"kind"`
	Model  string `json:"model"`
	Effort string `json:"effort,omitempty"`
	State  string `json:"state"`
	// ParentCall is the transcript tool call that spawned the run.
	ParentCall string `json:"parentCall,omitempty"`
	// JobID is the background job that carries this child, when it has one.
	JobID     string `json:"jobId,omitempty"`
	StartedAt int64  `json:"startedAt"` // unix milliseconds
	UpdatedAt int64  `json:"updatedAt"`
}

type subagentTranscriptView struct {
	Run      subagentRunView  `json:"run"`
	Messages []historyMessage `json:"messages"`
	After    int              `json:"after"`
	Next     int              `json:"next"`
	Total    int              `json:"total"`
	Live     bool             `json:"live"`
}

func subagentRunOf(r delegation.RunInfo) subagentRunView {
	return subagentRunView{
		Ref: r.Ref, Name: r.Name, Kind: r.Kind, Model: r.Model, Effort: r.Effort, State: string(r.State), ParentCall: r.ParentToolCallID, JobID: r.JobID,
		StartedAt: r.StartedAt.UnixMilli(), UpdatedAt: r.UpdatedAt.UnixMilli(),
	}
}

func (s *Server) subagentRuns(w http.ResponseWriter, _ *http.Request) {
	runs, err := s.ctl().SubagentRuns()
	if err != nil {
		refuseSubagent(w, err)
		return
	}
	out := make([]subagentRunView, 0, len(runs))
	for _, r := range runs {
		out = append(out, subagentRunOf(r))
	}
	writeJSON(w, out)
}

// subagentTranscript reads one run's conversation a page at a time. The text
// leaves through the same credential masking a saved transcript goes through,
// and the indices are the run's own, so a reader pages by what it was told.
func (s *Server) subagentTranscript(w http.ResponseWriter, r *http.Request) {
	after, _ := strconv.Atoi(r.URL.Query().Get("after"))
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	after = max(after, 0)
	limit = min(max(limit, 0), subagentPageMax)
	page, err := s.ctl().SubagentTranscript(r.PathValue("ref"), after, limit)
	if err != nil {
		refuseSubagent(w, err)
		return
	}
	writeJSON(w, formatSubagentTranscript(page))
}

func formatSubagentTranscript(page delegation.RunTranscript) subagentTranscriptView {
	rows := historyMessages(provider.RedactMessages(page.Messages))
	shown := make([]historyMessage, 0, len(rows))
	for _, m := range rows {
		if m.Role == string(provider.RoleSystem) {
			continue
		}
		if m.Steer && m.HostAuthored {
			if body, ok := delegation.TrimParentGuidance(m.Content); ok {
				m.Content = body
				m.HostAuthored = false
			}
		}
		m.MsgIndex += page.After
		shown = append(shown, m)
	}
	return subagentTranscriptView{Run: subagentRunOf(page.Info), Messages: shown, After: page.After, Next: page.Next, Total: page.Total, Live: page.Live}
}

func (s *Server) subagentSteer(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Text string `json:"text"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, subagentSteerBodyMax)).Decode(&req); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			refuse(w, http.StatusRequestEntityTooLarge, "subagent.steer_too_large", delegation.ErrSteerTooLarge.Error(), nil)
			return
		}
		badBody(w)
		return
	}
	if err := s.ctl().SubagentSteer(r.PathValue("ref"), req.Text); err != nil {
		refuseSubagentSteer(w, err)
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

// subagentTranscriptStream pushes transcript pages over SSE from Last-Event-ID
// (or ?after=) until the run stops or the client disconnects.
func (s *Server) subagentTranscriptStream(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		refuse(w, http.StatusInternalServerError, "stream.unsupported", "this transport cannot stream", nil)
		return
	}
	ref := r.PathValue("ref")
	cursor := subagentStreamCursor(r)
	sub, err := s.ctl().SubscribeSubagentTranscript(ref)
	if err != nil {
		refuseSubagent(w, err)
		return
	}
	defer sub.Cancel()
	page, err := s.ctl().SubagentTranscript(ref, cursor, 0)
	if err != nil {
		refuseSubagent(w, err)
		return
	}
	_ = http.NewResponseController(w).SetWriteDeadline(time.Time{})
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("X-Accel-Buffering", "no")

	send := func(view subagentTranscriptView) {
		b, err := json.Marshal(view)
		if err != nil {
			return
		}
		fmt.Fprintf(w, "id: %d\ndata: %s\n\n", view.Next, b)
		flusher.Flush()
	}
	sendDelta := func(ev event.Event) {
		b, err := json.Marshal(eventwire.ToWire(redactSubagentEvent(ev)))
		if err != nil {
			return
		}
		fmt.Fprintf(w, "event: delta\ndata: %s\n\n", b)
		flusher.Flush()
	}
	lastState := page.Info.State
	lastLive := page.Live
	emitPages := func(first delegation.RunTranscript, force bool) (delegation.RunTranscript, bool) {
		cur := first
		for {
			view := formatSubagentTranscript(cur)
			if force || len(view.Messages) > 0 || cur.Next > cursor || cur.Info.State != lastState || cur.Live != lastLive {
				send(view)
				lastState = cur.Info.State
				lastLive = cur.Live
				force = false
			}
			cursor = cur.Next
			if cur.Next >= cur.Total {
				return cur, cur.Live
			}
			next, err := s.ctl().SubagentTranscript(ref, cursor, 0)
			if err != nil {
				return cur, false
			}
			cur = next
		}
	}
	if _, live := emitPages(page, true); !live {
		return
	}
	for _, ev := range sub.InFlight {
		sendDelta(ev)
	}
	keepalive := time.NewTicker(sseKeepaliveInterval)
	defer keepalive.Stop()
	flushWake := func(open bool) bool {
		next, err := s.ctl().SubagentTranscript(ref, cursor, 0)
		if err != nil {
			return false
		}
		_, live := emitPages(next, false)
		return live && open
	}
	for {
		// Prioritize committed pages over subsequent deltas when both are ready.
		select {
		case _, open := <-sub.Wake:
			if !flushWake(open) {
				return
			}
			continue
		default:
		}
		select {
		case _, open := <-sub.Wake:
			if !flushWake(open) {
				return
			}
		case ev := <-sub.Deltas:
			sendDelta(ev)
		case <-keepalive.C:
			fmt.Fprint(w, ": keepalive\n\n")
			flusher.Flush()
		case <-r.Context().Done():
			return
		}
	}
}

func redactSubagentEvent(e event.Event) event.Event {
	e.Text = secrets.RedactCredentials(e.Text)
	e.Detail = secrets.RedactCredentials(e.Detail)
	e.Tool.Args = secrets.RedactCredentials(e.Tool.Args)
	e.Tool.Output = secrets.RedactCredentials(e.Tool.Output)
	e.Tool.Err = secrets.RedactCredentials(e.Tool.Err)
	return e
}

func subagentStreamCursor(r *http.Request) int {
	if raw := strings.TrimSpace(r.Header.Get("Last-Event-ID")); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n >= 0 {
			return n
		}
	}
	if n, err := strconv.Atoi(strings.TrimSpace(r.URL.Query().Get("after"))); err == nil && n >= 0 {
		return n
	}
	return 0
}

func refuseSubagentSteer(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, delegation.ErrSubagentNotFound):
		refuse(w, http.StatusNotFound, "subagent.not_found", err.Error(), nil)
	case errors.Is(err, delegation.ErrSubagentNotOwned):
		refuse(w, http.StatusForbidden, "subagent.not_owned", err.Error(), nil)
	case errors.Is(err, delegation.ErrSubagentNotRunning):
		refuse(w, http.StatusConflict, "subagent.not_running", err.Error(), nil)
	case errors.Is(err, delegation.ErrSubagentSettling):
		refuse(w, http.StatusConflict, "subagent.settling", err.Error(), nil)
	case errors.Is(err, delegation.ErrSteerEmpty):
		refuse(w, http.StatusBadRequest, "subagent.steer_empty", err.Error(), nil)
	case errors.Is(err, delegation.ErrSteerTooLarge):
		refuse(w, http.StatusRequestEntityTooLarge, "subagent.steer_too_large", err.Error(), nil)
	case errors.Is(err, delegation.ErrSteerRateLimited):
		refuse(w, http.StatusTooManyRequests, "subagent.steer_rate_limited", err.Error(), nil)
	default:
		refuse(w, http.StatusInternalServerError, "subagent.steer_failed", err.Error(), map[string]any{"detail": err.Error()})
	}
}

func refuseSubagent(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, delegation.ErrSubagentNotFound):
		refuse(w, http.StatusNotFound, "subagent.not_found", err.Error(), nil)
	case errors.Is(err, delegation.ErrSubagentNotOwned):
		refuse(w, http.StatusForbidden, "subagent.not_owned", err.Error(), nil)
	default:
		refuse(w, http.StatusInternalServerError, "subagent.read_failed", err.Error(), map[string]any{"detail": err.Error()})
	}
}
