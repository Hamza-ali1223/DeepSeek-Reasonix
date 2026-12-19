package agent

import (
	"reflect"
	"testing"

	"reasonix/internal/contract/provider"
)

func TestBodyChainCacheMatchesBodyChain(t *testing.T) {
	var cache bodyChainCache

	msgs := []provider.Message{
		{Role: provider.RoleUser, Content: "u1"},
		{Role: provider.RoleAssistant, Content: "a1"},
	}
	if got, want := cache.Compute(msgs), BodyChain(msgs); !reflect.DeepEqual(got, want) {
		t.Fatalf("initial mismatch: got %v want %v", got, want)
	}

	// Append-only growth + derived tail.
	msgs = append(msgs,
		provider.Message{Role: provider.RoleUser, Content: "u2"},
		provider.Message{Role: provider.RoleUser, Content: "derived", Derived: true},
	)
	if got, want := cache.Compute(msgs), BodyChain(msgs); !reflect.DeepEqual(got, want) {
		t.Fatalf("append mismatch: got %v want %v", got, want)
	}

	// Mid-prefix mutation must recompute from the changed index onward.
	rewritten := append([]provider.Message(nil), msgs...)
	rewritten[1].Content = "a1-rewritten"
	if got, want := cache.Compute(rewritten), BodyChain(rewritten); !reflect.DeepEqual(got, want) {
		t.Fatalf("rewrite mismatch: got %v want %v", got, want)
	}

	// Truncation / compaction.
	shorter := rewritten[:1]
	if got, want := cache.Compute(shorter), BodyChain(shorter); !reflect.DeepEqual(got, want) {
		t.Fatalf("truncate mismatch: got %v want %v", got, want)
	}

	// Empty / derived-only input.
	if got := cache.Compute([]provider.Message{{Role: provider.RoleUser, Content: "d", Derived: true}}); got != nil {
		t.Fatalf("expected nil for derived-only, got %v", got)
	}
}
