package delegation

import (
	"errors"
	"os"
	"strings"
	"unicode/utf8"

	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/state/sessionstore"
)

const (
	maxInFlightBytes   = 64 << 10
	deltaSubscriberCap = 64
)

// TranscriptSubscription carries committed-transcript wakeups and live
// mid-round child events for one sub-agent run.
type TranscriptSubscription struct {
	Wake     <-chan struct{}
	Deltas   <-chan event.Event
	InFlight []event.Event
	Cancel   func()
}

type liveRound struct {
	reasoning strings.Builder
	text      strings.Builder
	modelRef  string
	tools     []event.Tool
}

func (r *liveRound) reset() {
	r.reasoning.Reset()
	r.text.Reset()
	r.modelRef = ""
	r.tools = nil
}

func (r *liveRound) snapshot() []event.Event {
	var out []event.Event
	if r.reasoning.Len() > 0 {
		out = append(out, event.Event{Kind: event.Reasoning, Text: r.reasoning.String(), ModelRef: r.modelRef})
	}
	if r.text.Len() > 0 {
		out = append(out, event.Event{Kind: event.Text, Text: r.text.String(), ModelRef: r.modelRef})
	}
	for _, tc := range r.tools {
		out = append(out, event.Event{Kind: event.ToolDispatch, Tool: tc})
	}
	return out
}

func appendBounded(b *strings.Builder, s string) {
	if s == "" || b.Len() >= maxInFlightBytes {
		return
	}
	rem := maxInFlightBytes - b.Len()
	if len(s) > rem {
		for rem > 0 && !utf8.RuneStart(s[rem]) {
			rem--
		}
		s = s[:rem]
	}
	b.WriteString(s)
}

// ObserveChildEvent records bounded in-flight state for a running sub-agent
// and fans out the un-mutated event non-blockingly to live SSE subscribers.
func (s *SubagentStore) ObserveChildEvent(ref string, e event.Event) {
	if s == nil || ref == "" {
		return
	}
	switch e.Kind {
	case event.Reasoning, event.Text, event.ToolDispatch, event.ToolResult, event.ToolProgress:
	case event.StreamAttempt:
		if e.StreamAttempt.Action != event.StreamAttemptDiscard {
			return
		}
	default:
		return
	}
	s.mu.Lock()
	if live := s.live[ref]; live != nil {
		if live.inFlight == nil {
			live.inFlight = &liveRound{}
		}
		r := live.inFlight
		switch e.Kind {
		case event.Reasoning:
			if e.ModelRef != "" {
				r.modelRef = e.ModelRef
			}
			appendBounded(&r.reasoning, e.Text)
		case event.Text:
			if e.ModelRef != "" {
				r.modelRef = e.ModelRef
			}
			appendBounded(&r.text, e.Text)
		case event.ToolDispatch:
			replaced := false
			for i := range r.tools {
				if r.tools[i].ID == e.Tool.ID && e.Tool.ID != "" {
					r.tools[i] = e.Tool
					replaced = true
					break
				}
			}
			if !replaced {
				r.tools = append(r.tools, e.Tool)
			}
		case event.ToolResult:
			for i := range r.tools {
				if r.tools[i].ID == e.Tool.ID && e.Tool.ID != "" {
					r.tools = append(r.tools[:i], r.tools[i+1:]...)
					break
				}
			}
		case event.StreamAttempt:
			r.reset()
		}
	}
	for ch := range s.deltaWaiters[ref] {
		select {
		case ch <- e:
		default:
		}
	}
	s.mu.Unlock()
}

func (s *SubagentStore) onSessionAppend(ref string, role provider.Role) {
	if s == nil || ref == "" {
		return
	}
	s.mu.Lock()
	if live := s.live[ref]; live != nil && live.inFlight != nil {
		switch role {
		case provider.RoleAssistant:
			live.inFlight.reasoning.Reset()
			live.inFlight.text.Reset()
			live.inFlight.modelRef = ""
		case provider.RoleTool:
			live.inFlight.tools = nil
		}
	}
	for ch := range s.waiters[ref] {
		select {
		case ch <- struct{}{}:
		default:
		}
	}
	s.mu.Unlock()
}

// SubscribeTranscript returns committed-transcript wakeups and live mid-round
// deltas for ref. Ownership is verified up front; an already-finished run
// returns a closed wake channel so callers flush the final snapshot and exit.
func (s *SubagentStore) SubscribeTranscript(ref, parentSession, workspaceRoot string) (TranscriptSubscription, error) {
	noop := func() {}
	if s == nil || !sessionstore.ValidSubagentRef(strings.TrimSpace(ref)) {
		return TranscriptSubscription{Cancel: noop}, ErrSubagentNotFound
	}
	ref = strings.TrimSpace(ref)
	meta, err := s.LoadMeta(ref)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			if s.starting(ref) {
				return s.registerSubscriber(ref), nil
			}
			return TranscriptSubscription{Cancel: noop}, ErrSubagentNotFound
		}
		return TranscriptSubscription{Cancel: noop}, err
	}
	meta.Ref = ref
	if err := s.checkOwner(ref, meta, parentSession, workspaceRoot); err != nil {
		return TranscriptSubscription{Cancel: noop}, err
	}
	s.mu.Lock()
	active := s.live[ref] != nil || s.locked[ref]
	if !active {
		s.mu.Unlock()
		return TranscriptSubscription{Wake: closedSignal, Cancel: noop}, nil
	}
	var inFlight []event.Event
	if live := s.live[ref]; live != nil && live.inFlight != nil {
		inFlight = live.inFlight.snapshot()
	}
	sub := s.registerSubscriberLocked(ref, inFlight)
	s.mu.Unlock()
	return sub, nil
}

func (s *SubagentStore) registerSubscriber(ref string) TranscriptSubscription {
	s.mu.Lock()
	defer s.mu.Unlock()
	var inFlight []event.Event
	if live := s.live[ref]; live != nil && live.inFlight != nil {
		inFlight = live.inFlight.snapshot()
	}
	return s.registerSubscriberLocked(ref, inFlight)
}

func (s *SubagentStore) registerSubscriberLocked(ref string, inFlight []event.Event) TranscriptSubscription {
	wake := make(chan struct{}, 1)
	deltas := make(chan event.Event, deltaSubscriberCap)
	if s.waiters == nil {
		s.waiters = map[string]map[chan struct{}]struct{}{}
	}
	if s.waiters[ref] == nil {
		s.waiters[ref] = map[chan struct{}]struct{}{}
	}
	s.waiters[ref][wake] = struct{}{}
	if s.deltaWaiters == nil {
		s.deltaWaiters = map[string]map[chan event.Event]struct{}{}
	}
	if s.deltaWaiters[ref] == nil {
		s.deltaWaiters[ref] = map[chan event.Event]struct{}{}
	}
	s.deltaWaiters[ref][deltas] = struct{}{}
	return TranscriptSubscription{
		Wake:     wake,
		Deltas:   deltas,
		InFlight: inFlight,
		Cancel:   func() { s.removeSubscriber(ref, wake, deltas) },
	}
}

func (s *SubagentStore) removeSubscriber(ref string, wake chan struct{}, deltas chan event.Event) {
	s.mu.Lock()
	if subs := s.waiters[ref]; subs != nil {
		delete(subs, wake)
		if len(subs) == 0 {
			delete(s.waiters, ref)
		}
	}
	if dsubs := s.deltaWaiters[ref]; dsubs != nil {
		delete(dsubs, deltas)
		if len(dsubs) == 0 {
			delete(s.deltaWaiters, ref)
		}
	}
	s.mu.Unlock()
}
