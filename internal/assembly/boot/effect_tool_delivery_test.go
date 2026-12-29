package boot

import (
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/ablation"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/htmlspec"
	"reasonix/internal/contract/provider"
	"reasonix/internal/contract/tool"
	"reasonix/internal/contract/tooldelivery"
	"reasonix/internal/session/control"
	"reasonix/internal/state/sessionstore"
)

type stubMCPTool struct {
	name       string
	server     string
	authorized bool
}

func (s stubMCPTool) Name() string        { return s.name }
func (s stubMCPTool) Description() string { return "stub mcp tool " + s.name }
func (s stubMCPTool) Schema() json.RawMessage {
	return json.RawMessage(`{"type":"object","properties":{}}`)
}
func (s stubMCPTool) Execute(context.Context, json.RawMessage) (string, error) { return "ok", nil }
func (s stubMCPTool) ReadOnly() bool                                           { return true }
func (s stubMCPTool) MCPServerName() string                                    { return s.server }
func (s stubMCPTool) MCPRawToolName() string                                   { return s.name }
func (s stubMCPTool) MCPServerAuthorized() bool                                { return s.authorized }

func hasSchemaName(schemas []provider.ToolSchema, name string) bool {
	for _, s := range schemas {
		if s.Name == name {
			return true
		}
	}
	return false
}

func schemaDescription(schemas []provider.ToolSchema, name string) string {
	for _, s := range schemas {
		if s.Name == name {
			return s.Description
		}
	}
	return ""
}

func TestToolDeliveryBootSurfaceEstimatesAndLocking(t *testing.T) {
	dir := testenv.TempDir(t)
	sessionDir := filepath.Join(testenv.TempDir(t), "sessions")

	ctrl, err := Build(context.Background(), Options{
		Sink:           event.Discard,
		WorkspaceRoot:  dir,
		SessionDir:     sessionDir,
		NativeSurfaces: true,
		AgentPreset:    AgentPresetBalanced,
	})
	if err != nil {
		t.Fatal(err)
	}
	defer ctrl.Close()

	// Default is minimal and unlocked before Turn 1.
	if got := ctrl.ToolDelivery(); got != "minimal" {
		t.Fatalf("default ToolDelivery = %q, want minimal", got)
	}
	if ctrl.ToolDeliveryLocked() {
		t.Fatal("fresh chat must be unlocked before Turn 1")
	}

	minSchemas := ctrl.ToolSchemas()
	if hasSchemaName(minSchemas, "grep") || hasSchemaName(minSchemas, htmlspec.ToolName) {
		t.Fatal("minimal mode must keep grep and render_html deferred behind use_capability")
	}
	if !hasSchemaName(minSchemas, "use_capability") {
		t.Fatal("minimal mode must expose use_capability")
	}

	// Estimates must report System + Tools without mutating the live surface.
	est := ctrl.ToolDeliveryEstimates()
	if est.Minimal.TotalTokens <= est.Minimal.ToolTokens || est.Minimal.ToolTokens <= 0 {
		t.Fatalf("unexpected minimal estimate: %+v", est.Minimal)
	}
	if est.Full.TotalTokens <= est.Minimal.TotalTokens || est.Full.ToolCount <= est.Minimal.ToolCount {
		t.Fatalf("expected Full estimate > Minimal: minimal=%+v full=%+v", est.Minimal, est.Full)
	}
	if hasSchemaName(ctrl.ToolSchemas(), "grep") {
		t.Fatal("ToolDeliveryEstimates must not mutate the live registry surface")
	}

	// Switching to full before Turn 1 exposes built-ins upfront and drops them from use_capability's deferred index.
	if err := ctrl.SetToolDelivery("full"); err != nil {
		t.Fatalf("SetToolDelivery(full): %v", err)
	}
	// Estimates must remain identical before and after switching mode (no live-visibility skew).
	estAfter := ctrl.ToolDeliveryEstimates()
	if estAfter != est {
		t.Fatalf("ToolDeliveryEstimates shifted after toggle: before=%+v after=%+v", est, estAfter)
	}
	if got := ctrl.ToolDelivery(); got != "full" {
		t.Fatalf("ToolDelivery after switch = %q, want full", got)
	}
	fullSchemas := ctrl.ToolSchemas()
	if !hasSchemaName(fullSchemas, "grep") || !hasSchemaName(fullSchemas, "glob") || !hasSchemaName(fullSchemas, htmlspec.ToolName) {
		t.Fatal("full mode must expose grep, glob, and render_html upfront")
	}
	if !hasSchemaName(fullSchemas, "use_capability") {
		t.Fatal("full mode must keep use_capability visible")
	}
	useCapDesc := schemaDescription(fullSchemas, "use_capability")
	if strings.Contains(useCapDesc, "Deferred built-ins:") || strings.Contains(useCapDesc, "Deferred tools:") {
		t.Fatalf("use_capability description should not list upfront built-ins as deferred in full mode:\n%s", useCapDesc)
	}

	// Simulate Turn 1 history so the session becomes locked.
	sessionPath := sessionstore.NewSessionPath(sessionDir, "delivery-test")
	ctrl.AdoptHistory([]provider.Message{
		{Role: provider.RoleSystem, Content: "sys"},
		{Role: provider.RoleUser, Content: "hello"},
		{Role: provider.RoleAssistant, Content: "hi"},
	}, sessionPath)
	if !ctrl.ToolDeliveryLocked() {
		t.Fatal("ToolDeliveryLocked must be true after Turn 1")
	}
	if err := ctrl.SetToolDelivery("minimal"); !errors.Is(err, control.ErrToolDeliveryLocked) {
		t.Fatalf("post-Turn-1 SetToolDelivery error = %v, want ErrToolDeliveryLocked", err)
	}
	if err := ctrl.SetToolDelivery("bogus"); !errors.Is(err, control.ErrInvalidToolDelivery) {
		t.Fatalf("invalid SetToolDelivery error = %v, want ErrInvalidToolDelivery", err)
	}

	// Snapshot persists tool_delivery on BranchMeta.
	if err := ctrl.Snapshot(); err != nil {
		t.Fatalf("Snapshot: %v", err)
	}
	meta, ok, err := sessionstore.LoadBranchMeta(ctrl.SessionPath())
	if err != nil || !ok {
		t.Fatalf("LoadBranchMeta: ok=%v err=%v", ok, err)
	}
	if meta.ToolDelivery != "full" {
		t.Fatalf("persisted BranchMeta.ToolDelivery = %q, want full", meta.ToolDelivery)
	}

	// ForkSessionTail preserves ToolDelivery from source BranchMeta.
	tailPath, _, err := ctrl.ForkSessionTail(ctrl.SessionPath())
	if err != nil {
		t.Fatalf("ForkSessionTail: %v", err)
	}
	tailMeta, ok, err := sessionstore.LoadBranchMeta(tailPath)
	if err != nil || !ok || tailMeta.ToolDelivery != "full" {
		t.Fatalf("ForkSessionTail meta = %+v ok=%v err=%v, want tool_delivery=full", tailMeta, ok, err)
	}

	// NewSession resets back to minimal and unlocked.
	if err := ctrl.NewSession(); err != nil {
		t.Fatalf("NewSession: %v", err)
	}
	if ctrl.ToolDelivery() != "minimal" || ctrl.ToolDeliveryLocked() {
		t.Fatalf("NewSession state: mode=%q locked=%v, want minimal unlocked", ctrl.ToolDelivery(), ctrl.ToolDeliveryLocked())
	}
}

func TestFullSurfaceFiltersUnauthorizedUncachedMCPAndUnreachableTools(t *testing.T) {
	reg := tool.NewRegistry()
	for _, x := range tool.Builtins() {
		reg.Add(x)
	}
	reg.Add(stubMCPTool{name: "mcp__ok__ping", server: "ok", authorized: true})
	reg.Add(stubMCPTool{name: "mcp__unauth__secret", server: "unauth", authorized: false})
	reg.Add(stubMCPTool{name: "mcp__uncached__lazy", server: "uncached", authorized: true})

	spec := ToolSurfaceSpec{
		GoalTurnsUnreachable: true,
		Ablation:             ablation.New(ablation.Evidence),
		PinnedMCP:            map[string]bool{},
		KnownMCP:             map[string]bool{"ok": true, "unauth": true},
	}

	revBefore := reg.SchemaRevision()
	est := EstimateProviderSurfaceTokens(reg, "system prompt", tooldelivery.Full, spec)
	if reg.SchemaRevision() != revBefore {
		t.Fatal("EstimateProviderSurfaceTokens must not bump SchemaRevision")
	}
	if est.TotalTokens <= est.ToolTokens || est.ToolCount == 0 {
		t.Fatalf("unexpected estimate: %+v", est)
	}

	ApplyProviderToolSurface(reg, tooldelivery.Full, spec)
	schemas := reg.Schemas()
	if !hasSchemaName(schemas, "mcp__ok__ping") {
		t.Fatal("authorized boot-known MCP tool must be visible in Full mode")
	}
	if hasSchemaName(schemas, "mcp__unauth__secret") {
		t.Fatal("unauthorized MCP tool must NEVER be visible in Full mode")
	}
	if hasSchemaName(schemas, "mcp__uncached__lazy") {
		t.Fatal("uncached MCP tool must NEVER be visible in Full mode")
	}
	if hasSchemaName(schemas, "update_goal") {
		t.Fatal("GoalOnlyToolNames must stay hidden when GoalTurnsUnreachable")
	}
	if hasSchemaName(schemas, "complete_step") {
		t.Fatal("EvidenceToolNames must stay hidden when Evidence ablation is off")
	}
}

func TestToolDeliveryConcurrentSchemasForAndSwitchRaceFree(t *testing.T) {
	dir := testenv.TempDir(t)
	ctrl, err := Build(context.Background(), Options{
		Sink:           event.Discard,
		WorkspaceRoot:  dir,
		SessionDir:     filepath.Join(testenv.TempDir(t), "sessions"),
		NativeSurfaces: true,
		AgentPreset:    AgentPresetBalanced,
	})
	if err != nil {
		t.Fatal(err)
	}
	defer ctrl.Close()

	var wg sync.WaitGroup
	for range 4 {
		wg.Go(func() {
			for range 40 {
				est := ctrl.ToolDeliveryEstimates()
				if est.Full.TotalTokens <= est.Minimal.TotalTokens {
					t.Errorf("unexpected estimate under concurrency: %+v", est)
					return
				}
			}
		})
	}
	for id := range 2 {
		wg.Go(func() {
			modes := []string{"full", "minimal"}
			for j := range 40 {
				_ = ctrl.SetToolDelivery(modes[(id+j)%2])
			}
		})
	}
	wg.Wait()

	t.Run("submit_vs_switch", func(t *testing.T) {
		for range 12 {
			reg := tool.NewRegistry()
			for _, x := range tool.Builtins() {
				reg.Add(x)
			}
			spec := ToolSurfaceSpec{}
			ApplyProviderToolSurface(reg, tooldelivery.Minimal, spec)
			c := control.New(control.Options{
				Sink: event.Discard,
				ToolDelivery: control.ToolDeliveryOptions{
					Initial: tooldelivery.Minimal,
					Apply: func(mode tooldelivery.Mode) {
						ApplyProviderToolSurface(reg, mode, spec)
					},
				},
			})
			var raceWG sync.WaitGroup
			var switchErr error
			raceWG.Add(2)
			go func() {
				defer raceWG.Done()
				switchErr = c.SetToolDelivery("full")
			}()
			go func() {
				defer raceWG.Done()
				c.Submit("ping")
			}()
			raceWG.Wait()
			if switchErr != nil && !errors.Is(switchErr, control.ErrToolDeliveryLocked) {
				c.Close()
				t.Fatalf("unexpected SetToolDelivery error: %v", switchErr)
			}
			wantFull := c.ToolDelivery() == "full"
			if gotFull := reg.ProviderVisible("grep"); gotFull != wantFull {
				c.Close()
				t.Fatalf("registry visible(grep)=%v does not match ToolDelivery()=%q", gotFull, c.ToolDelivery())
			}
			c.Close()
		}
	})
}
