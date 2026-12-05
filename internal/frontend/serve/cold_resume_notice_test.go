package serve

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/config"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/eventwire"
	"reasonix/internal/contract/provider"
	"reasonix/internal/runtime/agent"
	"reasonix/internal/session/control"
	"reasonix/internal/state/sessionstore"
)

// Opening a cold session through serve/resumeInto emits cold_resume during
// Resume(); resetting the previous session's broadcaster view must not erase
// that notice before a newly attached Studio pane subscribes.
func TestResumeIntoKeepsColdResumeNoticeForAttachingPane(t *testing.T) {
	dir := testenv.TempDir(t)
	saved := sessionstore.NewSession("sys")
	for i := range 8 {
		saved.Add(provider.Message{Role: provider.RoleUser, Content: strings.Repeat("module "+string(rune('a'+i))+" callers ", 1500)})
		saved.Add(provider.Message{Role: provider.RoleAssistant, Content: strings.Repeat("caches config once ", 1500)})
	}
	path := sessionstore.NewSessionPath(dir, "cold")
	if err := saved.Save(path); err != nil {
		t.Fatalf("save: %v", err)
	}
	if _, err := sessionstore.EnsureBranchMeta(path); err != nil {
		t.Fatalf("meta: %v", err)
	}
	// Backdate branch metadata so the session is undeniably past the cold-cache window.
	if err := sessionstore.UpdateBranchMeta(path, false, func(m *sessionstore.BranchMeta) error {
		m.UpdatedAt = time.Now().Add(-24 * time.Hour)
		return nil
	}); err != nil {
		t.Fatalf("backdate meta: %v", err)
	}

	bc := NewBroadcaster()
	bc.Emit(event.Event{Kind: event.Notice, Level: event.LevelInfo, Text: "stale notice from previous session"})
	exec := agent.New(nil, nil, sessionstore.NewSession("sys"), agent.Options{ContextWindow: 1_000_000, ArchiveDir: dir}, event.Discard)
	ctrl := control.New(control.Options{Executor: exec, SessionDir: dir, Label: "test", Sink: bc})
	t.Cleanup(func() { ctrl.Close() })
	srv := New(ctrl, bc, config.ServeConfig{})

	if status, err := srv.resumeInto(path); err != nil || status != http.StatusNoContent {
		t.Fatalf("resumeInto = (%d, %v), want (204, nil)", status, err)
	}

	ch, unsub := bc.SubscribeAttached()
	defer unsub()
	var sawCold bool
	for {
		select {
		case f := <-ch:
			var w eventwire.Event
			if err := json.Unmarshal(f.Data, &w); err != nil {
				t.Fatalf("unmarshal frame: %v", err)
			}
			if w.Kind == "stream_watermark" {
				if !sawCold {
					t.Fatal("attaching pane reached stream_watermark without receiving cold_resume notice")
				}
				return
			}
			if strings.Contains(w.Text, "stale notice from previous session") {
				t.Fatalf("previous session notice leaked across resume: %s", f.Data)
			}
			if w.Kind == "notice" && w.Code == event.NoticeCodeColdResume {
				p, ok := event.DecodeColdResume(w.Detail)
				if !ok || !p.Compact {
					t.Fatalf("cold_resume payload = (%+v, ok=%v), want compact=true", p, ok)
				}
				sawCold = true
			}
		case <-time.After(2 * time.Second):
			t.Fatal("timed out waiting for SubscribeAttached frames")
		}
	}
}
