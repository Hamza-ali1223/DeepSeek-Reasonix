package boot

import (
	"context"
	"path/filepath"
	"testing"

	"reasonix/internal/base/testenv"
	"reasonix/internal/contract/event"
	"reasonix/internal/contract/htmlspec"
	"reasonix/internal/contract/provider"
)

func TestRenderHTMLCapabilityVisibilityAndUnifiedSurface(t *testing.T) {
	dir := testenv.TempDir(t)
	sessionDir := filepath.Join(testenv.TempDir(t), "sessions")

	minimal, err := Build(context.Background(), Options{
		Sink:           event.Discard,
		WorkspaceRoot:  dir,
		SessionDir:     sessionDir,
		NativeSurfaces: true,
		AgentPreset:    AgentPresetBalanced,
	})
	if err != nil {
		t.Fatal(err)
	}
	defer minimal.Close()

	hasVisible := func(schemas []provider.ToolSchema, name string) bool {
		for _, s := range schemas {
			if s.Name == name {
				return true
			}
		}
		return false
	}

	if hasVisible(minimal.ToolSchemas(), htmlspec.ToolName) {
		t.Fatal("render_html must stay hidden behind use_capability to keep the unified provider prefix cache-stable")
	}
	if !hasVisible(minimal.ToolSchemas(), "use_capability") {
		t.Fatal("expected use_capability to be provider-visible")
	}

	delivery, err := Build(context.Background(), Options{
		Sink:           event.Discard,
		WorkspaceRoot:  dir,
		SessionDir:     sessionDir,
		NativeSurfaces: true,
		AgentPreset:    AgentPresetDelivery,
	})
	if err != nil {
		t.Fatal(err)
	}
	defer delivery.Close()

	if hasVisible(delivery.ToolSchemas(), htmlspec.ToolName) {
		t.Fatal("render_html must keep the same unified provider surface across Balanced and Delivery presets")
	}
}
