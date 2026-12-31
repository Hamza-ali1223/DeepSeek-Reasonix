package boot

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"reasonix/internal/contract/tool"
	"reasonix/internal/contract/tooldelivery"
)

type benchTool struct {
	name   string
	desc   string
	schema json.RawMessage
}

func (t benchTool) Name() string            { return t.name }
func (t benchTool) Description() string     { return t.desc }
func (t benchTool) Schema() json.RawMessage { return t.schema }
func (t benchTool) ReadOnly() bool          { return true }
func (t benchTool) Execute(context.Context, json.RawMessage) (string, error) {
	return "", nil
}

func BenchmarkEstimateProviderSurfaceTokens40(b *testing.B) {
	reg := tool.NewRegistry()
	for i := range 40 {
		reg.Add(benchTool{
			name:   fmt.Sprintf("tool_%02d", i),
			desc:   strings.Repeat("tool description detail ", 6),
			schema: json.RawMessage(`{"type":"object","properties":{"path":{"type":"string"},"limit":{"type":"integer"}}}`),
		})
	}
	sys := strings.Repeat("system prompt instructions\n", 100)
	spec := ToolSurfaceSpec{}
	b.ResetTimer()
	for range b.N {
		_ = EstimateProviderSurfaceTokens(reg, sys, tooldelivery.Minimal, spec)
		_ = EstimateProviderSurfaceTokens(reg, sys, tooldelivery.Full, spec)
	}
}
