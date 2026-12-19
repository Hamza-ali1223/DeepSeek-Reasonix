package serve

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/event"
	"reasonix/internal/state/store"
)

func TestMuxEnvelopeBytesMatchesJSONMarshal(t *testing.T) {
	panes := []string{"pane-1", `pane<"special">&\n`, "日本語/pane"}
	frame, err := json.Marshal(map[string]string{"kind": "text", "delta": `hello <world> & "friends"`})
	if err != nil {
		t.Fatalf("json.Marshal frame: %v", err)
	}
	for _, pane := range panes {
		want, err := json.Marshal(muxEnvelopeView{Pane: pane, Frame: json.RawMessage(frame)})
		if err != nil {
			t.Fatalf("json.Marshal: %v", err)
		}
		got := muxEnvelopeBytes(muxPanePrefix(pane), frame)
		if !bytes.Equal(got, want) {
			t.Fatalf("pane %q:\ngot:  %s\nwant: %s", pane, got, want)
		}
	}
}

func TestReplayLogAndSubscriberCompaction(t *testing.T) {
	var log replayLog
	payload := bytes.Repeat([]byte("a"), 256<<10)
	for seq := int64(1); seq <= 120; seq++ {
		log.add(seq, event.Message, payload)
	}
	if log.head != 0 && log.head*2 >= len(log.frames) {
		t.Fatalf("replayLog did not compact: head=%d len=%d", log.head, len(log.frames))
	}
	frames, complete := log.since(118)
	if !complete || len(frames) != 2 || frames[0].seq != 119 || frames[1].seq != 120 {
		t.Fatalf("unexpected since(118): complete=%v len=%d", complete, len(frames))
	}

	sub := newSubscriber()
	defer sub.close()
	for i := int64(1); i <= 200; i++ {
		sub.push(Frame{Seq: i, Data: []byte(`{"kind":"turn_done"}`)}, false)
		got := <-sub.ch
		if got.Seq != i {
			t.Fatalf("expected seq %d, got %d", i, got.Seq)
		}
	}
	sub.mu.Lock()
	head, qlen := sub.head, len(sub.queue)
	sub.mu.Unlock()
	if head != 0 || qlen != 0 {
		t.Fatalf("expected drained subscriber queue reset, got head=%d len=%d", head, qlen)
	}

	// Stalled subscriber: fill ch without draining, then evict past queueBudget.
	stalled := newSubscriber()
	defer stalled.close()
	big := bytes.Repeat([]byte("b"), 512<<10)
	for i := int64(1); i <= 300; i++ {
		stalled.push(Frame{Seq: i, Data: big}, false)
	}
	stalled.mu.Lock()
	sHead, sCap := stalled.head, cap(stalled.queue)
	stalled.mu.Unlock()
	if sHead >= 64 || sCap > 256 {
		t.Fatalf("stalled subscriber queue leaked backing array: head=%d cap=%d", sHead, sCap)
	}
}

func TestWireLogWriteFrameSkipsDeltaAndDoesNotAliasFrameData(t *testing.T) {
	dir := testenv.TempDir(t)
	sessionPath := filepath.Join(dir, "s1.jsonl")
	var wl wireLog

	// Invalid JSON with a skipped kind proves writeFrame skips without unmarshaling.
	wl.writeFrame(sessionPath, Frame{Kind: "text", Data: []byte("not-json")})
	if _, err := os.Stat(store.SessionWireLog(sessionPath)); !os.IsNotExist(err) {
		t.Fatalf("expected no wire log file for skipped text frame, err=%v", err)
	}

	// Extra capacity in backing array must not be overwritten with '\n'.
	backing := []byte(`{"kind":"turn_done"}X`)
	frameData := backing[:len(backing)-1]
	wl.writeFrame(sessionPath, Frame{Kind: "turn_done", Data: frameData})
	if backing[len(backing)-1] != 'X' {
		t.Fatalf("wireLog.writeFrame mutated frame backing array: got %q", backing[len(backing)-1])
	}
	raw, err := os.ReadFile(store.SessionWireLog(sessionPath))
	if err != nil {
		t.Fatalf("read wire log: %v", err)
	}
	if string(raw) != "{\"kind\":\"turn_done\"}\n" {
		t.Fatalf("unexpected wire log content: %q", string(raw))
	}
}

type countingFlusher struct {
	*httptest.ResponseRecorder
	flushes int
}

func (c *countingFlusher) Flush() {
	c.flushes++
	c.ResponseRecorder.Flush()
}

func TestStreamFramesBatchesQueuedFrames(t *testing.T) {
	ch := make(chan Frame, 8)
	ch <- Frame{Seq: 1, Data: []byte(`{"kind":"turn_started"}`)}
	ch <- Frame{Data: []byte(`{"kind":"text","delta":"a"}`)}
	ch <- Frame{Data: []byte(`{"kind":"text","delta":"b"}`)}
	ch <- Frame{Seq: 2, Data: []byte(`{"kind":"turn_done"}`)}
	close(ch)

	rec := &countingFlusher{Resp�nseRecorder: httptest.NewRecorder()}
	req := httptest.NewRequest(http.MethodGet, "/events", nil).WithContext(context.Background())
	streamFrames(rec, req, NewBroadcaster(), ch)

	// 1 flush for ": connected" + 1 flush for the 4 already-queued frames.
	if rec.flushes != 2 {
		t.Fatalf("expected 2 flushes for connected + 4 queued frames, got %d", rec.flushes)
	}
	body := rec.Body.String()
	for _, want := range []string{"id: 1\ndata: {\"kind\":\"turn_started\"}\n\n", "data: {\"kind\":\"text\",\"delta\":\"a\"}\n\n", "id: 2\ndata: {\"kind\":\"turn_done\"}\n\n"} {
		if !strings.Contains(body, want) {
			t.Fatalf("missing expected SSE frame %q in %q", want, body)
		}
	}
}
