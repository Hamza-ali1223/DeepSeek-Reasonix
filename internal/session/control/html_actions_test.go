package control

import (
	"encoding/json"
	"errors"
	"path/filepath"
	"strings"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/htmlspec"
	"reasonix/internal/contract/provider"
	"reasonix/internal/contract/surfacespec"
	"reasonix/internal/contract/tool"
	"reasonix/internal/runtime/agent"
	"reasonix/internal/state/sessionstore"
)

func TestHTMLCanvasActionSubmitRedactsAndEnforces16KiBCap(t *testing.T) {
	const rawSpec = `{"title":"Budget Picker","html":"<button>Send</button>","return_input":true}`
	sess := sessionstore.NewSession("system")
	sess.Add(provider.Message{Role: provider.RoleUser, Content: "task"})
	sess.Add(provider.Message{Role: provider.RoleAssistant, ToolCalls: []provider.ToolCall{{ID: "call-html", Name: htmlspec.ToolName, Arguments: rawSpec}}})
	sess.Add(provider.Message{Role: provider.RoleTool, ToolCallID: "call-html", Content: `{"nonblocking":true}`})

	registry := tool.NewRegistry()
	registry.Add(agent.NewRenderHTMLTool(agent.RenderHTMLOptions{NativeCanvas: true}))
	exec := agent.New(nil, registry, sess, agent.Options{}, event.Discard)
	ctrl := New(Options{Runner: exec, Executor: exec, Registry: registry, Sink: event.Discard, SessionPath: filepath.Join(testenv.TempDir(t), "session.jsonl")})
	defer ctrl.Close()
	if err := ctrl.SetInboxPaused(true); err != nil {
		t.Fatal(err)
	}

	parsed, err := htmlspec.Parse([]byte(rawSpec))
	if err != nil {
		t.Fatal(err)
	}
	if err := ctrl.PublishNativeSurface("call-html", parsed.ID()); err != nil {
		t.Fatal(err)
	}

	state, err := ctrl.SurfaceActionState("call-html")
	if err != nil {
		t.Fatal(err)
	}
	if !state.Active || state.Action.SurfaceID != parsed.ID() {
		t.Fatalf("expected active html action state, got %+v", state)
	}

	// Reject payload > 16 KiB.
	hugeReq := SurfaceActionRequest{
		Action: surfacespec.Action{
			SurfaceID: parsed.ID(),
			SessionID: state.Action.SessionID,
			CallID:    "call-html",
			ActionID:  htmlspec.ActionID,
			RequestID: "req-huge",
			Values:    json.RawMessage(`{"data":"` + strings.Repeat("a", htmlspec.MaxInputBytes) + `"}`),
		},
		Delivery: "queue",
	}
	if _, err := ctrl.SubmitSurfaceAction(hugeReq, nil); !errors.Is(err, surfacespec.ErrValueInvalid) {
		t.Fatalf("expected ErrValueInvalid for >16 KiB payload, got %v", err)
	}

	// Valid payload with secret is redacted and enqueued.
	secret := "sk-1234567890abcdef1234567890abcdef"
	validReq := SurfaceActionRequest{
		Action: surfacespec.Action{
			SurfaceID: parsed.ID(),
			SessionID: state.Action.SessionID,
			CallID:    "call-html",
			ActionID:  htmlspec.ActionID,
			RequestID: "req-ok",
			Values:    json.RawMessage(`{"label":"Apply budget","data":{"apiKey":"` + secret + `","amount":42}}`),
		},
		Delivery: "queue",
	}
	rec, err := ctrl.SubmitSurfaceAction(validReq, nil)
	if err != nil {
		t.Fatal(err)
	}
	_, env, err := ctrl.ReadInboxItem(rec.ItemID)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(env.SubmitText, secret) {
		t.Fatalf("secret leaked into enqueued submit payload: %s", env.SubmitText)
	}
	if !strings.Contains(env.SubmitText, `"amount":42`) {
		t.Fatalf("expected structured amount in enqueued payload, got %s", env.SubmitText)
	}
}
