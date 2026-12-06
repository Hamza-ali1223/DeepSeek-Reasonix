package boot

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"sync"
	"testing"
	"time"

	"reasonix/internal/contract/config"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/provider"
	"reasonix/internal/session/control"
)

type scriptedToolCall struct {
	name string
	args map[string]any
}

type scriptedToolProvider struct {
	mu    sync.Mutex
	calls []scriptedToolCall
	step  int
}

func (p *scriptedToolProvider) Name() string { return "boot-effect-write-card-delete" }

func (p *scriptedToolProvider) Stream(_ context.Context, _ provider.Request) (<-chan provider.Chunk, error) {
	p.mu.Lock()
	idx := p.step
	p.step++
	var next *scriptedToolCall
	if idx < len(p.calls) {
		c := p.calls[idx]
		next = &c
	}
	p.mu.Unlock()
	ch := make(chan provider.Chunk, 3)
	if next != nil {
		raw, _ := json.Marshal(next.args)
		ch <- provider.Chunk{
			Type:     provider.ChunkToolCall,
			ToolCall: &provider.ToolCall{ID: "tc" + strconv.Itoa(idx+1), Name: next.name, Arguments: string(raw)},
		}
	} else {
		ch <- provider.Chunk{Type: provider.ChunkText, Text: "done"}
	}
	ch <- provider.Chunk{Type: provider.ChunkDone}
	close(ch)
	return ch, nil
}

func TestEffectWriteCardFolderStillAsksBeforeRecursiveDelete(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("the delete runs through a POSIX shell")
	}
	isolateConfigHome(t)
	dir := robustTempDir(t)
	t.Chdir(dir)
	granted := extraRootFolder(t)
	victim := filepath.Join(granted, "victim")
	if err := os.MkdirAll(victim, 0o755); err != nil {
		t.Fatal(err)
	}

	script := &scriptedToolProvider{}
	const kind = "boot-effect-write-card-delete"
	provider.Register(kind, func(provider.Config) (provider.Provider, error) { return script, nil })
	writeFile(t, dir, "reasonix.toml", `
default_model = "test-model"

[agent]
system_prompt = "BASE"

[[providers]]
name = "test-model"
kind = "`+kind+`"
model = "x"
`)
	approveWorkspace(t, dir)

	var ctrl *control.Controller
	var writeCardAsked bool
	build := func(onApproval func(event.Approval)) *control.Controller {
		var c *control.Controller
		var err error
		c, err = Build(context.Background(), Options{
			Sink: event.FuncSink(func(e event.Event) {
				if e.Kind == event.ApprovalRequest {
					onApproval(e.Approval)
				}
			}),
		})
		if err != nil {
			t.Fatalf("Build: %v", err)
		}
		c.SetToolApprovalMode(control.ToolApprovalYolo)
		c.EnableInteractiveApproval()
		return c
	}

	script.calls = []scriptedToolCall{{
		name: "write_file",
		args: map[string]any{"path": filepath.Join(granted, "note.txt"), "content": "hello"},
	}}
	ctrl = build(func(a event.Approval) {
		if a.Tool == control.WriteScopeApprovalTool {
			writeCardAsked = true
			go ctrl.Approve(a.ID, true, false, true)
		}
	})
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	_ = ctrl.Run(ctx, "write note outside workspace")
	ctrl.Close()

	if !writeCardAsked {
		t.Fatal("expected write_scope card before writing outside workspace")
	}
	if _, err := os.Stat(filepath.Join(granted, "note.txt")); err != nil {
		t.Fatalf("approved write did not land: %v", err)
	}

	var deleteCards []event.Approval
	var allowDelete bool
	var ctrl2 *control.Controller
	script.mu.Lock()
	script.calls = []scriptedToolCall{{
		name: "bash",
		args: map[string]any{"command": "rm -rf '" + filepath.ToSlash(victim) + "'"},
	}}
	script.step = 0
	script.mu.Unlock()

	ctrl2 = build(func(a event.Approval) {
		if a.Tool == control.DeleteScopeApprovalTool {
			deleteCards = append(deleteCards, a)
			allow := allowDelete
			go ctrl2.Approve(a.ID, allow, false, false)
		}
	})
	defer func() { ctrl2.Close() }()
	_ = ctrl2.Run(ctx, "delete victim inside write-card folder")

	if len(deleteCards) != 1 {
		t.Fatalf("delete_scope cards asked = %d, want 1 (write-card folder must not exempt recursive deletes)", len(deleteCards))
	}
	if _, err := os.Stat(victim); err != nil {
		t.Fatalf("declined recursive delete still removed victim: %v", err)
	}

	// Approving the delete card allows that single recursive delete to proceed.
	allowDelete = true
	script.mu.Lock()
	script.step = 0
	script.mu.Unlock()
	_ = ctrl2.Run(ctx, "retry delete after approval")
	if len(deleteCards) != 2 {
		t.Fatalf("delete_scope cards asked = %d, want 2", len(deleteCards))
	}
	if _, err := os.Stat(victim); !os.IsNotExist(err) {
		t.Fatalf("approved recursive delete did not remove victim: %v", err)
	}
}

func TestEffectAllowWriteFolderNeedsNoDeleteCard(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("the delete runs through a POSIX shell")
	}
	isolateConfigHome(t)
	dir := robustTempDir(t)
	t.Chdir(dir)
	configured := extraRootFolder(t)
	victim := filepath.Join(configured, "victim")
	if err := os.MkdirAll(victim, 0o755); err != nil {
		t.Fatal(err)
	}

	userCfgPath := config.RootsForHome("").UserConfigPath()
	if err := os.MkdirAll(filepath.Dir(userCfgPath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(userCfgPath, []byte("[sandbox]\nallow_write = ["+strconv.Quote(configured)+"]\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	script := &scriptedToolProvider{
		calls: []scriptedToolCall{{
			name: "bash",
			args: map[string]any{"command": "rm -rf '" + filepath.ToSlash(victim) + "'"},
		}},
	}
	const kind = "boot-effect-allow-write-delete"
	provider.Register(kind, func(provider.Config) (provider.Provider, error) { return script, nil })
	writeFile(t, dir, "reasonix.toml", `
default_model = "test-model"

[agent]
system_prompt = "BASE"

[[providers]]
name = "test-model"
kind = "`+kind+`"
model = "x"
`)
	approveWorkspace(t, dir)

	var deleteCards []event.Approval
	ctrl, err := Build(context.Background(), Options{
		Sink: event.FuncSink(func(e event.Event) {
			if e.Kind == event.ApprovalRequest && e.Approval.Tool == control.DeleteScopeApprovalTool {
				deleteCards = append(deleteCards, e.Approval)
			}
		}),
	})
	if err != nil {
		t.Fatalf("Build: %v", err)
	}
	defer func() { ctrl.Close() }()
	ctrl.SetToolApprovalMode(control.ToolApprovalYolo)
	ctrl.EnableInteractiveApproval()

	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	_ = ctrl.Run(ctx, "delete victim inside allow_write folder")

	if len(deleteCards) != 0 {
		t.Fatalf("delete_scope cards asked = %d, want 0 for explicit allow_write folder", len(deleteCards))
	}
	if _, err := os.Stat(victim); !os.IsNotExist(err) {
		t.Fatalf("expected victim inside allow_write folder to be deleted, stat err = %v", err)
	}
}
