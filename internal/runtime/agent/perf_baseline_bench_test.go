package agent

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"reasonix/internal/contract/provider"
)

func seedBenchMessages(n int) []provider.Message {
	msgs := make([]provider.Message, 0, n)
	body := strings.Repeat("assistant output with tool calls and context ", 10)
	for i := range n {
		role := provider.RoleUser
		if i%2 == 1 {
			role = provider.RoleAssistant
		}
		m := provider.Message{
			Role:    role,
			Content: fmt.Sprintf("msg-%03d: %s", i, body),
		}
		if role == provider.RoleAssistant {
			m.ToolCalls = []provider.ToolCall{{
				ID:        fmt.Sprintf("call-%d", i),
				Name:      "bash",
				Arguments: `{"command":"go test ./..."}`,
			}}
		}
		msgs = append(msgs, m)
	}
	return msgs
}

func seedBenchSchemas(n int) []provider.ToolSchema {
	out := make([]provider.ToolSchema, n)
	for i := range n {
		out[i] = provider.ToolSchema{
			Name:        fmt.Sprintf("tool_%02d", n-i),
			Description: strings.Repeat("tool description detail ", 6),
			Parameters:  json.RawMessage(`{"type":"object","properties":{"path":{"type":"string"},"limit":{"type":"integer"}}}`),
		}
	}
	return out
}

func BenchmarkBodyChainCacheCompute200(b *testing.B) {
	base := seedBenchMessages(200)
	var cache bodyChainCache
	_ = cache.Compute(base)
	next := append(append([]provider.Message(nil), base...), provider.Message{
		Role:    provider.RoleUser,
		Content: "next turn prompt",
	})
	b.ResetTimer()
	for i := range b.N {
		next[len(next)-1].Content = fmt.Sprintf("next turn prompt %d", i)
		_ = cache.Compute(next)
	}
}

func BenchmarkCaptureShape40Tools(b *testing.B) {
	sys := strings.Repeat("system prompt instructions and rules\n", 100)
	schemas := seedBenchSchemas(40)
	b.ResetTimer()
	for range b.N {
		_ = CaptureShape(sys, schemas, 0)
	}
}
